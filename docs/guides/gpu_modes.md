# Normal and High-end mode

The project runs on any computer. With a strong NVIDIA card, High-end mode uses larger settings for two steps: finding buildings in photos and
turning drone photos into 3D. Everything else is the same in both modes.

**What to expect:** more detail and speed in photogrammetry, which nobody has measured here yet. For finding buildings the large model was **not measurably better** than
the small one (experiment E8: +0.1 points, 95% interval from −1.7 to +2.2). Normal mode loses nothing we could show.

| Step | Normal GPU (or none) | High-end GPU (NVIDIA, 8 GB or more) |
|---|---|---|
| Globe and 3D view in the browser | Preset that suits the screen's card | Ultra, if the screen's card can take it |
| Drone photos to 3D | NodeODM on the processor, up to profile *High* | NodeODM on the card, up to profile *Ultra* |
| Buildings in aerial photos | FLAIR Swin-Tiny, 121 MB | FLAIR Swin-Large, 810 MB |
| Rooms to flats, floor counts | Same small models: they need no graphics card | Same |
| IDs, checks T0 to T4, rights, exports | **Same** | **Same** |

A test makes sure that no rule can even ask which mode is running.

## Choosing a mode

* **On the site:** the *Performance* button at the bottom left, with **Auto**, **Normal GPU** and **High-end GPU**. The choice is remembered on
  this device and sent along with each survey, so it never changes anything for other users. `?compute=high` in the address does the same.
* **When starting:** `./run.sh --compute high --odm` (Windows: `.\run.ps1 -Compute high` or `run.bat high`).
* **On a server:** the environment variable `ULPIN_COMPUTE=auto|normal|high`.
* **On the command line:** `ulpin3d-survey --compute high …`

The job's own wish comes first, then the environment variable, then Auto. Auto picks High-end only for an NVIDIA card with
at least 8 GB.

**Nothing falls back silently.** If you ask for High-end and the machine cannot do it, the work runs in Normal mode and the site,
the job and the result all say "High-end GPU not found, running Normal", with the reason. Your screen and the server are
two machines; the menu shows what was found on each.

## Setting up

```
make setup                  any computer
make setup-nvidia           NVIDIA card: ONNX Runtime with CUDA
make setup-intel            Intel processor or graphics: ONNX Runtime with OpenVINO

pip install -e .[convert]   once, to convert the photo models
ulpin3d-models fetch flair-tiny       Normal
ulpin3d-models fetch flair-large      High-end
```

The three builds of ONNX Runtime cannot be installed side by side, so each command removes the others. AMD cards run on the
processor for now. Intel graphics need the driver `intel-compute-runtime`. Without it OpenVINO uses the processor, with the
same results.

For an NVIDIA card, `make setup-nvidia` looks at the driver first: from version 1.27 on ONNX Runtime needs CUDA 13 and so driver 580 or newer. With an older
driver it installs the last version for CUDA 12. The CUDA libraries come along with pip.

A device counts only after it has really run a model. ONNX Runtime itself would continue on the processor with nothing but a
warning.

Without the photo model, buildings are found from their heights alone, and the result says so. `ULPIN_PHOTO_MODEL=off` switches it off.

## What is measured, and what is not

`results/E08_buildings.json` compares both photo models on 16 Dutch squares against the official building register, and
`results/normal/E11_modes.json` holds the speed on a laptop without an NVIDIA card.

**Not yet run:** speed and memory on an NVIDIA card, and photogrammetry with the *Ultra* profile. To fill the gap, open
`experiments/E11_modes/high_end_gpu.ipynb` on a machine with an NVIDIA card (a free cloud notebook is enough for the models) and
commit the file it writes to `results/high/`.
