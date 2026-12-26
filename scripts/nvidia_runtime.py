#!/usr/bin/env python3
"""Print which build of ONNX Runtime fits the NVIDIA driver of this computer. `make setup-nvidia` and the notebook of E11 install what it prints.

From version 1.27 on ONNX Runtime needs CUDA 13, and that needs driver 580 or newer. An older driver needs an older version. The extras bring the CUDA
libraries along, so no CUDA toolkit has to be installed; ulpin3d.compute.models loads them.
"""
import re
import subprocess

CUDA_13_DRIVER = 580
PACKAGE = "onnxruntime-gpu[cuda,cudnn]"


def requirement(driver: str) -> str:
    major = re.match(r"\s*(\d+)\.", driver)
    if not major:
        raise ValueError(f"no driver version in {driver!r}")
    return PACKAGE if int(major.group(1)) >= CUDA_13_DRIVER else PACKAGE + "<1.27"


if __name__ == "__main__":
    try:
        found = subprocess.run(["nvidia-smi", "--query-gpu=driver_version", "--format=csv,noheader"], capture_output=True, text=True, check=True).stdout
    except (OSError, subprocess.CalledProcessError):
        raise SystemExit("No NVIDIA driver was found on this computer (nvidia-smi does not answer).")
    print(requirement(found))
