# Security

## Reporting a problem

Please do not open a public issue. Use the [private form](https://github.com/piyushshukla11/3D_ULPIN/security/advisories/new) on GitHub; only the maintainers can read it. You need a GitHub account.

Tell us which version (commit) you used, what an attacker could do, and the steps to repeat it. This is a research prototype kept by a small team, so we cannot promise a time
for an answer. We will tell you what we found, and name you in the change log if you want.

Only the newest state of the `pro1` branch gets fixes.

## What we already know

- **The server has no login.** Anyone who can reach it can read everything and, unless it is read-only, register objects and record decisions under any name.
- **On a public address, run it read-only** with `ULPIN_READ_ONLY=1`. `start.sh` and the hosting files do that by default; `run.sh` does not, because it only listens on your own computer.
  See [configuration.md](docs/specification/configuration.md#read-only-server).
- **Do not store real records.** Personal data is not encrypted, and nobody has reviewed the security from outside. What is missing: [limitations.md](docs/evaluation/limitations.md#not-ready-for-real-records).
- **Tokens in `frontend/.env.local` end up in the finished website**, where every visitor can read them. Restrict a Cesium ion token to your own address.

These four are not worth a report. A way around the read-only mode, a changed log that `/audit/verify` does not notice, or a public ID that leads back to a place certainly are.
