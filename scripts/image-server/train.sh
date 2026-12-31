#!/usr/bin/env bash
# Train a house-style LoRA on Z-Image Turbo from a folder of NN.png + NN.txt pairs (a caption per picture, starting with the trigger word).
# Usage: train.sh DATASET_DIR [OUT_DIR] [STEPS]      Needs a 24 GB NVIDIA GPU, git, python3 and a CUDA build of PyTorch in the active Python.
set -euo pipefail
DATASET=$(realpath "${1:?usage: train.sh DATASET_DIR [OUT_DIR] [STEPS]}")
OUT=$(realpath -m "${2:-$PWD/lora-out}")
STEPS=${3:-1800}
HERE=$(cd "$(dirname "$0")" && pwd)
TK=${AI_TOOLKIT_DIR:-$HOME/ai-toolkit}
PY=${PYTHON:-python3}

[ -d "$TK" ] || git clone -q https://github.com/ostris/ai-toolkit.git "$TK"
git -C "$TK" checkout -q 0f955ad  # the version this was tested with
$PY -c "import torch; assert torch.cuda.is_available()" || { echo "PyTorch with CUDA is needed first"; exit 1; }
(cd "$TK" && $PY -c "import toolkit") 2>/dev/null || (cd "$TK" && $PY -m pip install -q -r requirements_base.txt torchvision)

# ai-toolkit imports torchaudio; it must be the build matching your torch (same version and CUDA), or its library fails to load.
if ! $PY -c "import torchaudio" 2>/dev/null; then
  read -r TV CU < <($PY -c "import torch; print(torch.__version__.split('+')[0], 'cu' + (torch.version.cuda or '').replace('.', ''))")
  $PY -m pip install -q --no-deps "torchaudio==$TV" --index-url "https://download.pytorch.org/whl/$CU"
fi
$PY -c "import jinja2, sys; sys.exit(tuple(map(int, jinja2.__version__.split('.')[:2])) < (3, 1))" 2>/dev/null || $PY -m pip install -q "jinja2>=3.1"  # Z-Image's text encoder needs the chat template
# Servers have no libGL, which full opencv-python needs; the headless build is the same module.
$PY -c "import cv2" 2>/dev/null || { $PY -m pip uninstall -y -q opencv-python; $PY -m pip install -q --force-reinstall --no-deps opencv-python-headless; }

export PYTORCH_CUDA_ALLOC_CONF=expandable_segments:True
mkdir -p "$OUT"
sed -e "s#__DATASET__#$DATASET#" -e "s#__OUT__#$OUT#" -e "s#__STEPS__#$STEPS#" -e "s#__NAME__#agops_style#" "$HERE/train.yaml" > "$OUT/config.yaml"
(cd "$TK" && $PY run.py "$OUT/config.yaml")
echo "LoRA: $OUT/agops_style/agops_style.safetensors"
