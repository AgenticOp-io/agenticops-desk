"""Small diffusers server with the OpenAI images API shape.

POST /v1/images/generations  {prompt, size "WxH", n, response_format:"b64_json"}
  -> {"data":[{"b64_json": "..."}]}      errors: {"error":{"message": ...}} with a non-200 status.
GET  /health -> model id and peak VRAM.

Model: env IMAGE_MODEL or --model, a short name below or any Hugging Face repo id.
All three short names are Apache-2.0 (checked 2026-12-30).
"""
import argparse, base64, gc, glob, io, os, re, subprocess, sys, threading, time

import torch
from diffusers import DiffusionPipeline
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

# repo id, steps, guidance. Few-step settings from each model card.
MODELS = {
    "flux1-schnell": ("black-forest-labs/FLUX.1-schnell", 4, 0.0),
    "flux2-klein": ("black-forest-labs/FLUX.2-klein-4B", 4, 1.0),
    "z-image-turbo": ("Tongyi-MAI/Z-Image-Turbo", 9, 0.0),
}

ap = argparse.ArgumentParser()
ap.add_argument("--model", default=os.environ.get("IMAGE_MODEL", "z-image-turbo"))
ap.add_argument("--port", type=int, default=int(os.environ.get("PORT", "8000")))
ap.add_argument("--host", default=os.environ.get("HOST", "127.0.0.1"))
args, _ = ap.parse_known_args()

repo, steps, guidance = MODELS.get(args.model, (args.model, 4, 0.0))
steps = int(os.environ.get("STEPS", steps))


def build_pipe():
    p = DiffusionPipeline.from_pretrained(repo, torch_dtype=torch.bfloat16)
    # A 12B model does not fit 24 GB whole; OFFLOAD=1 moves parts to the CPU (slower). Default: only FLUX.1.
    if os.environ.get("OFFLOAD", "1" if args.model == "flux1-schnell" else "0") == "1":
        p.enable_model_cpu_offload()
    else:
        p.to("cuda")
    return p


pipe = build_pipe()
lock = threading.Lock()  # one picture at a time on one GPU
app = FastAPI()
HERE = os.path.dirname(os.path.abspath(__file__))
WORK = os.environ.get("TRAIN_DIR", os.path.join(HERE, "train-work"))
lora_path = None


def load_lora(path):
    """Replace the current LoRA (if any) with the weights at `path`."""
    global lora_path
    with lock:
        if lora_path:
            pipe.unload_lora_weights()
        pipe.load_lora_weights(path)
        lora_path = path
    print(f"LoRA loaded: {path}", flush=True)


if os.environ.get("LORA"):
    load_lora(os.environ["LORA"])  # LORA=/path/to/file.safetensors; the trigger word "agops style" in the prompt turns it on


def fail(status, msg):
    return JSONResponse({"error": {"message": msg}}, status_code=status)


@app.get("/health")
def health():
    return {"model": repo, "steps": steps, "lora": lora_path, "peak_vram_gb": torch.cuda.max_memory_allocated() / 1e9}


# --- Training: POST /v1/train {"images":[{"name","b64","caption"}], "steps": n?}, GET /v1/train for progress. One job at a time.
job = {"state": "idle", "step": 0, "of": 0, "message": ""}
job_lock = threading.Lock()


def run_train(folder, out, steps):
    # The trainer needs the whole GPU and most of the RAM: drop the picture pipeline first, rebuild it after.
    global pipe, lora_path
    prev, err = lora_path, None
    with lock:
        try:
            pipe, lora_path = None, None
            gc.collect()
            torch.cuda.empty_cache()
            log = open(os.path.join(out, "train.log"), "w")
            p = subprocess.Popen(["bash", os.path.join(HERE, "train.sh"), folder, os.path.join(out, "run"), str(steps)],
                                 stdout=log, stderr=subprocess.STDOUT, env={**os.environ, "PYTHON": sys.executable})
            while p.poll() is None:
                time.sleep(5)
                tail = open(os.path.join(out, "train.log"), errors="replace").read()[-4000:]
                m = re.findall(r"agops_style[^\n\r]*?(\d+)/(\d+) \[", tail)  # the training bar is labelled with the job name
                if m:
                    job.update(step=int(m[-1][0]), of=int(m[-1][1]))
            if p.returncode != 0:
                raise RuntimeError("training failed: " + open(os.path.join(out, "train.log"), errors="replace").read()[-400:])
        except Exception as e:
            err = e
        pipe = build_pipe()
    try:
        if err:
            raise err
        files = sorted(glob.glob(os.path.join(out, "run", "*", "*.safetensors")), key=os.path.getmtime)
        if not files:
            raise RuntimeError("training finished but wrote no LoRA file")
        load_lora(files[-1])
        job.update(state="done", step=job["of"], message=f"LoRA loaded: {files[-1]}")
    except Exception as e:
        job.update(state="failed", message=str(e))
        if prev:
            load_lora(prev)

@app.get("/v1/train")
def train_status():
    return dict(job)


@app.post("/v1/train")
async def train_start(req: Request):
    try:
        body = await req.json()
        items = body["images"]
        if not items:
            raise ValueError("images is empty")
        steps = int(body.get("steps", 1800))
    except Exception as e:
        return fail(400, f"bad request: {e}")
    with job_lock:
        if job["state"] == "running":
            return fail(409, "a training job is already running")
        job.update(state="running", step=0, of=steps, message="starting")
    try:
        out = os.path.join(WORK, str(int(time.time())))
        folder = os.path.join(out, "set")
        os.makedirs(folder)
        for i, it in enumerate(items):
            stem = re.sub(r"[^A-Za-z0-9_-]", "_", os.path.splitext(str(it.get("name", i)))[0]) or str(i)
            open(os.path.join(folder, stem + ".png"), "wb").write(base64.b64decode(it["b64"]))
            cap = str(it.get("caption", ""))
            open(os.path.join(folder, stem + ".txt"), "w").write(cap if cap.startswith("agops style") else "agops style, " + cap)
    except Exception as e:
        job.update(state="failed", message=str(e))
        return fail(400, f"bad images: {e}")
    threading.Thread(target=run_train, args=(folder, out, steps), daemon=True).start()
    return {"state": "running"}


@app.post("/v1/images/generations")
async def generate(req: Request):
    try:
        body = await req.json()
        prompt = body["prompt"]
        # Clients (the app) don't know the trigger word; with a house-style LoRA loaded, every picture uses it.
        if lora_path and not prompt.startswith("agops style"):
            prompt = "agops style, " + prompt
        w, h = (int(x) for x in str(body.get("size", "1024x1024")).split("x"))
        n = max(1, min(int(body.get("n", 1)), 4))
        seed = body.get("seed")  # optional, not part of the OpenAI shape: same seed, same picture
    except Exception as e:
        return fail(400, f"bad request: {e}")
    try:
        out = []
        with lock:
            t = time.time()
            for i in range(n):
                gen = torch.Generator("cuda").manual_seed(int(seed) + i) if seed is not None else None
                img = pipe(prompt=prompt, width=w, height=h, num_inference_steps=steps,
                           guidance_scale=guidance, generator=gen).images[0]
                buf = io.BytesIO()
                img.save(buf, "PNG")
                out.append({"b64_json": base64.b64encode(buf.getvalue()).decode()})
            print(f"{n} picture(s) {w}x{h} in {time.time() - t:.1f}s", flush=True)
        return {"data": out}
    except Exception as e:
        return fail(500, str(e))


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host=args.host, port=args.port)
