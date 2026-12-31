# Image server

A small diffusers server that answers the OpenAI images API, so the app's "Own server" image provider
(`electron/imageGen.ts`, `server()`) can use it. Needs a GPU with 24 GB (an L4 is enough).

```
pip install -r requirements.txt
huggingface-cli login            # only FLUX.1 schnell needs it: accept its terms on the model page first
IMAGE_MODEL=z-image-turbo python server.py --port 8000
```

`IMAGE_MODEL` (or `--model`) is `z-image-turbo`, `flux2-klein`, `flux1-schnell`, or any Hugging Face repo id.
`STEPS` overrides the step count. All three named models are Apache-2.0.

Request: `POST /v1/images/generations` with `{"prompt", "size": "1024x1024", "n": 1, "response_format": "b64_json"}`;
answer `{"data":[{"b64_json": "<png>"}]}`. Errors are `{"error":{"message"}}` with a non-200 status.
`GET /health` shows the model and peak VRAM.

## Train a house-style LoRA

`train.sh` trains a LoRA on Z-Image Turbo with [ostris/ai-toolkit](https://github.com/ostris/ai-toolkit) (MIT) from a folder of
`NN.png` + `NN.txt` pairs. Each caption is the picture's prompt and starts with the trigger word `agops style`.

```
./train.sh DATASET_DIR [OUT_DIR] [STEPS]     # default OUT_DIR ./lora-out, STEPS 1800
# result: OUT_DIR/agops_style/agops_style.safetensors
```

Needs a 24 GB NVIDIA GPU, **32 GB of RAM** (16 GB ran out; add swap if you have less), git, and a CUDA PyTorch in the active Python
(`PYTHON=/path/to/python ./train.sh ...` to pick one). `train.yaml` is the trainer config: rank 16, 8-bit AdamW, lr 1e-4, a
checkpoint every 100 steps. Running `train.sh` again with the same OUT_DIR resumes from the newest checkpoint, which is what you
want on a spot VM. On an L4 a step took about 4.5 s at 512-768 px, so 500 steps is under an hour.

Use it: `LORA=/path/agops_style.safetensors IMAGE_MODEL=z-image-turbo python server.py`. While a LoRA is loaded, the server adds `agops style,` to the start of every prompt that lacks it. The server prints `LoRA loaded: ...` at start-up and shows the file in `GET /health`.

### Train through the server

`POST /v1/train` with `{"images":[{"name":"01","b64":"<png base64>","caption":"..."}], "steps": 500}` writes the set to
`TRAIN_DIR` (default `./train-work`) and runs `train.sh` in the background. One job at a time: a second request gets 409.
Captions that do not start with `agops style` get it added. `GET /v1/train` returns
`{"state":"idle|running|done|failed","step":n,"of":n,"message":"..."}`. While a job runs, picture requests wait (the model is
moved off the GPU); when it finishes the server loads the new LoRA and the next pictures use it.

The server listens on 127.0.0.1 and has no login. Reach it through an SSH tunnel
(`ssh -L 8188:localhost:8000 user@gpu-host`) and set the provider URL in Settings to
`http://localhost:8188/v1/images/generations`. Only use `--host 0.0.0.0` behind a firewall.
