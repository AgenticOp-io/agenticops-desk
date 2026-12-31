"""Render the held-out prompts against a running server.py: python compare.py OUT_DIR PREFIX
PREFIX is "" for the plain model or "agops style, " for a server started with LORA=... (same seeds both times)."""
import base64, json, sys, urllib.request

PROMPTS = [
    "a robot and two engineers fixing a server rack in a workshop at dusk, warm lamp light, story details on the workbench",
    "a quiet office at night, one desk with three monitors glowing, a cat asleep on the keyboard, rain on the window",
    "a team of four workers and two robots building a wooden bridge over a river, morning mist",
    "a market street rooftop garden at sunset, three gardeners watering plants, a small drone delivering tea",
]
out, prefix = sys.argv[1], sys.argv[2]
for i, p in enumerate(PROMPTS, 1):
    req = urllib.request.Request("http://127.0.0.1:8000/v1/images/generations",
                                 json.dumps({"prompt": prefix + p, "size": "1024x1024", "n": 1, "seed": 100 + i,
                                             "response_format": "b64_json"}).encode(),
                                 {"Content-Type": "application/json"})
    data = json.load(urllib.request.urlopen(req, timeout=600))["data"][0]["b64_json"]
    open(f"{out}/{i:02d}.png", "wb").write(base64.b64decode(data))
    print("wrote", i, flush=True)
