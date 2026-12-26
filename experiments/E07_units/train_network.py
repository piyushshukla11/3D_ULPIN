"""Train M3: a graph neural network that scores pairs of rooms and finds common areas.

    python experiments/E07_units/train_network.py data/external/swiss_rooms.pkl models/units [--device cuda] [--plain]

`--plain` trains the baseline that sees the Swiss plans only as they are, without thicker walls, other sizes and missing labels.

The network sees the whole storey when it scores one pair. Training takes about 30 minutes on a laptop processor; a GPU
only makes it faster. The finished model runs on any processor.
"""
import argparse
import json
import pickle
import sys
import time
from pathlib import Path

import numpy as np
import torch
from torch import nn

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from common import split  # noqa: E402

from ulpin3d.delineation.rooms import USES  # noqa: E402
from ulpin3d.delineation.scores import PAIR_DOOR, ROOM_DOORS, network_inputs  # noqa: E402

HIDE = [{}, {"doors": True}, {"labels": True}, {"labels": True, "doors": True}]


def mlp(*sizes):
    layers = []
    for a, b in zip(sizes, sizes[1:]):
        layers += [nn.Linear(a, b), nn.SiLU()]
    return nn.Sequential(*layers[:-1])


class RoomNet(nn.Module):
    def __init__(self, node_size, pair_size, width=128, depth=6):
        super().__init__()
        self.node_in, self.pair_in = mlp(node_size, width, width), mlp(pair_size, width, width)
        self.pair_step = nn.ModuleList(mlp(4 * width, width, width) for _ in range(depth))
        self.gate = nn.ModuleList(nn.Linear(width, width) for _ in range(depth))
        self.send = nn.ModuleList(nn.Linear(width, width) for _ in range(depth))
        self.node_step = nn.ModuleList(mlp(3 * width, width, width) for _ in range(depth))
        self.node_norm = nn.ModuleList(nn.LayerNorm(width) for _ in range(depth))
        self.pair_norm = nn.ModuleList(nn.LayerNorm(width) for _ in range(depth))
        self.pair_out, self.node_out = mlp(4 * width, width, 1), mlp(2 * width, width, 1)

    @staticmethod
    def collect(values, index, size):
        """Sum of the rows of `values` that share an index."""
        where = index.unsqueeze(1).expand(-1, values.shape[1])
        return torch.zeros(size, values.shape[1], dtype=values.dtype, device=values.device).scatter_add(0, where, values)

    def storey(self, h, graph, graphs):
        count = self.collect(torch.ones_like(h[:, :1]), graph, graphs)
        return (self.collect(h, graph, graphs) / count.clamp(min=1.0))[graph]

    def forward(self, node, pair, index, graph, graph_ids):
        """`graph` holds the storey of each room; `graph_ids` is 0, 1, … for the storeys, so its length is their number."""
        n, graphs = node.shape[0], graph_ids.shape[0]
        h, e = self.node_in(node), self.pair_in(pair)
        a, b = index[0], index[1]
        for k in range(len(self.pair_step)):
            around = self.storey(h, graph, graphs)
            x, y = h[a], h[b]
            e = e + self.pair_step[k](torch.cat([x + y, (x - y).abs(), self.pair_norm[k](e), around[a]], 1))
            gate = torch.sigmoid(self.gate[k](e))
            total = self.collect(gate, a, n) + self.collect(gate, b, n)
            # 0.1 keeps the division stable when all gates are nearly closed; without it the result depended on rounding.
            message = (self.collect(gate * self.send[k](y), a, n) + self.collect(gate * self.send[k](x), b, n)) / (total + 0.1)
            h = h + self.node_step[k](torch.cat([self.node_norm[k](h), message, around], 1))
        around = self.storey(h, graph, graphs)
        x, y = h[a], h[b]
        return (self.pair_out(torch.cat([x + y, (x - y).abs(), e, around[a]], 1)).squeeze(1),
                self.node_out(torch.cat([h, around], 1)).squeeze(1))


def lose_doors(node, pair, index, rng):
    """Real plans leave out doors. Up to 30% of them disappear, together with their count in the rooms."""
    node, pair = node.copy(), pair.copy()
    pair[:, PAIR_DOOR] *= rng.random(len(pair)) >= rng.uniform(0, 0.3)
    node[:, ROOM_DOORS] = sum(np.bincount(side, pair[:, PAIR_DOOR], len(node)) for side in index) / 3
    return node, pair


def draw_differently(node, pair, rng):
    """The same storey as another country would build and label it: walls 0.6 to 1.5 times as thick, rooms 0.85 to 1.2 times as long, and
    some labels missing or swapped between living room and room."""
    node, pair = node.copy(), pair.copy()
    wall = np.maximum(pair[:, 0] / 5 * rng.uniform(0.6, 1.5) + rng.normal(0, 0.01, len(pair)), 0)
    pair[:, 0], pair[:, 1] = wall * 5, np.exp(-wall / 0.05)
    size = rng.uniform(0.85, 1.2)
    pair[:, 2] = np.log1p(np.expm1(pair[:, 2]) * size)
    node[:, len(USES)] = np.log1p(np.expm1(node[:, len(USES)]) * size ** 2)
    if node[:, 1:len(USES)].any():
        chance, use = rng.random(len(node)), node[:, :len(USES)].argmax(axis=1)
        living, room, unknown = USES.index("LIVING"), USES.index("ROOM"), USES.index("UNKNOWN")
        use = np.where(chance < 0.1, unknown, np.where((chance < 0.2) & (use == living), room, np.where((chance < 0.2) & (use == room), living, use)))
        node[:, :len(USES)] = np.eye(len(USES))[use]
    return node, pair


def batches(items, size, rng, vary=True):
    """Join storeys to one large graph. Each storey appears as one random kind of plan."""
    order = rng.permutation(len(items)) if rng is not None else np.arange(len(items))
    for start in range(0, len(order), size):
        parts, shift = {k: [] for k in ("node", "pair", "index", "graph", "same", "common")}, 0
        for number, k in enumerate(order[start:start + size]):
            variants, same, common, index = items[k]
            kind = int(rng.integers(4)) if rng is not None else k % 4
            node, pair = variants[kind]
            if rng is not None and "doors" not in HIDE[kind] and rng.random() < 0.5:
                node, pair = lose_doors(node, pair, index, rng)
            if rng is not None and vary and rng.random() < 0.5:
                node, pair = draw_differently(node, pair, rng)
            for key, value in (("node", node), ("pair", pair), ("index", index + shift), ("graph", np.full(len(node), number)),
                               ("same", same), ("common", common)):
                parts[key].append(value)
            shift += len(node)
        yield {k: torch.from_numpy(np.concatenate(v, axis=1 if k == "index" else 0)) for k, v in parts.items()}, number + 1


def prepare(graphs):
    out = []
    for g in graphs:
        a, b = g.truth[g.pairs[:, 0]], g.truth[g.pairs[:, 1]]
        out.append(([network_inputs(g.without(**h)) for h in HIDE], ((a == b) & (a >= 0)).astype(np.float32),
                    (g.truth < 0).astype(np.float32), g.pairs.T.astype(np.int64)))
    return out


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("data")
    p.add_argument("target")
    p.add_argument("--device", default="cuda" if torch.cuda.is_available() else "cpu")
    p.add_argument("--epochs", type=int, default=30)
    p.add_argument("--width", type=int, default=96)
    p.add_argument("--depth", type=int, default=5)
    p.add_argument("--plain", action="store_true", help="the baseline without varied plans; writes network_plain.onnx")
    p.add_argument("--seed", type=int, default=0, help="another start, order and variation of the plans; repeat.py measures how much that changes")
    a = p.parse_args()
    name = "network_plain" if a.plain else "network"
    torch.manual_seed(a.seed)
    rng = np.random.default_rng(a.seed)
    parts = {"train": [], "validation": []}
    for site, _, _, g in pickle.load(open(a.data, "rb")):
        if split(site) in parts and len(g.pairs):
            parts[split(site)].append(g)
    train, valid = prepare(parts["train"]), prepare(parts["validation"])
    net = RoomNet(train[0][0][0][0].shape[1], train[0][0][0][1].shape[1], a.width, a.depth).to(a.device)
    steps = a.epochs * -(-len(train) // 64)
    optimiser = torch.optim.AdamW(net.parameters(), lr=2e-3, weight_decay=1e-2)
    schedule = torch.optim.lr_scheduler.OneCycleLR(optimiser, 2e-3, total_steps=steps, pct_start=0.1)
    loss_of = nn.functional.binary_cross_entropy_with_logits

    def forward(batch, graphs):
        batch = {k: v.to(a.device) for k, v in batch.items()}
        pair, node = net(batch["node"], batch["pair"], batch["index"], batch["graph"], torch.arange(graphs, device=a.device))
        return loss_of(pair, batch["same"]), loss_of(node, batch["common"]), pair, batch["same"]

    start, best, history = time.time(), (np.inf, None), []
    for epoch in range(1, a.epochs + 1):
        net.train()
        for batch, graphs in batches(train, 64, rng, vary=not a.plain):
            pair_loss, node_loss, *_ = forward(batch, graphs)
            optimiser.zero_grad()
            (pair_loss + node_loss).backward()
            nn.utils.clip_grad_norm_(net.parameters(), 1.0)
            optimiser.step()
            schedule.step()
        net.eval()
        with torch.no_grad():
            seen = [(float(x), float(y), len(z), float(((z > 0) == (t > 0.5)).float().mean())) for x, y, z, t in
                    (forward(*b) for b in batches(valid, 64, None))]
        w = np.array([s[2] for s in seen])
        pair_loss, node_loss, right = (float(np.average([s[k] for s in seen], weights=w)) for k in (0, 1, 3))
        history.append([epoch, round(pair_loss, 4), round(node_loss, 4), round(right, 4)])
        if pair_loss + node_loss < best[0]:
            best = (pair_loss + node_loss, {k: v.detach().cpu().clone() for k, v in net.state_dict().items()})
        print(f"epoch {epoch:2}  pair loss {pair_loss:.4f}  common loss {node_loss:.4f}  pairs right {right:.2%}  {time.time() - start:.0f} s", flush=True)
    net.load_state_dict(best[1])
    net = net.cpu().eval()
    target = Path(a.target)
    target.mkdir(parents=True, exist_ok=True)
    batch, graphs = next(batches(valid, 2, None))
    names = ["node", "pair", "index", "graph", "graph_ids"]
    example = (batch["node"], batch["pair"], batch["index"], batch["graph"], torch.arange(graphs))
    torch.onnx.export(net, example, str(target / f"{name}.onnx"), input_names=names, output_names=["same_flat", "common_area"],
                      dynamic_axes={"node": {0: "rooms"}, "pair": {0: "pairs"}, "index": {1: "pairs"}, "graph": {0: "rooms"},
                                    "graph_ids": {0: "storeys"}, "same_flat": {0: "pairs"}, "common_area": {0: "rooms"}},
                      opset_version=17, dynamo=False)
    import onnxruntime
    batch, graphs = next(batches(valid, 32, None))
    session = onnxruntime.InferenceSession(str(target / f"{name}.onnx"), providers=["CPUExecutionProvider"])
    feed = dict(zip(names, (batch["node"], batch["pair"], batch["index"], batch["graph"], torch.arange(graphs))))
    with torch.no_grad():
        gap = float(np.abs(session.run(None, {k: v.numpy() for k, v in feed.items()})[0] - net(*feed.values())[0].numpy()).max())
    if gap > 1e-3:
        raise RuntimeError(f"the exported file differs from the trained network by {gap}")
    (target / f"{name}_training.json").write_text(json.dumps({
        "storeys": {k: len(v) for k, v in parts.items()}, "parameters": sum(v.numel() for v in net.parameters()), "width": a.width,
        "depth": a.depth, "epochs": a.epochs, "seed": a.seed, "device": a.device, "seconds": round(time.time() - start), "largest_export_difference": gap,
        "history": {"columns": ["epoch", "pair_loss", "common_loss", "pairs_right"], "rows": history}}, indent=1) + "\n")


if __name__ == "__main__":
    main()
