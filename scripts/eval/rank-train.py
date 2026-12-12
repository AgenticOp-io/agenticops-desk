# On the GPU VM: venv/bin/python rank-train.py rank-pairs.jsonl ranker.bin
# Learns the memory Reader's ranker from {"q", "d", "y"} pairs (rankPairs in electron/pure/learner.ts): a 768x768 matrix W
# applied to the query vector before its cosine with the stored note and exchange vectors (applyRanker in recallCore.ts).
# W starts at the identity and is pulled back toward it, so a few hundred pairs nudge the ranking instead of replacing it.
# Texts are embedded by the VM's own Ollama nomic-embed-text with recall's prefixes. If W ranks the held-out pairs no
# better than plain vectors, nothing is written (exit 3) and the desk keeps what it has.
# Output: 768*768 float32, little-endian, row-major.
import json, os, struct, sys, urllib.request
import torch
import torch.nn.functional as F


def embed(texts, prefix):
    uniq = list(dict.fromkeys(texts))  # each turn's exchange text appears twice (its positive and someone's negative)
    vecs = []
    for i in range(0, len(uniq), 32):
        body = json.dumps({"model": "nomic-embed-text", "input": [prefix + t for t in uniq[i : i + 32]], "truncate": True}).encode()
        req = urllib.request.Request("http://127.0.0.1:11434/api/embed", body, {"Content-Type": "application/json"})
        vecs += json.load(urllib.request.urlopen(req, timeout=300))["embeddings"]
        print(f"embedded {min(i + 32, len(uniq))}/{len(uniq)} {prefix.strip()}", flush=True)
    at = {t: i for i, t in enumerate(uniq)}
    return F.normalize(torch.tensor(vecs, dtype=torch.float32), dim=1)[[at[t] for t in texts]]


def auc(s, y):
    pos, neg = s[y == 1], s[y == 0]
    if not len(pos) or not len(neg):
        return None
    return ((pos[:, None] > neg[None, :]).float().mean() + 0.5 * (pos[:, None] == neg[None, :]).float().mean()).item()


def train(q, d, y, steps=400):
    dev = q.device
    eye = torch.eye(q.shape[1], device=dev)
    w = eye.clone().requires_grad_(True)
    a = torch.tensor(10.0, device=dev, requires_grad=True)  # cosines sit in a narrow band; scale them into logits
    b = torch.tensor(-5.0, device=dev, requires_grad=True)
    opt = torch.optim.Adam([w, a, b], lr=1e-3)
    for _ in range(steps):
        opt.zero_grad()
        s = (F.normalize(q @ w.T, dim=1) * d).sum(1)
        loss = F.binary_cross_entropy_with_logits(a * s + b, y) + 1e-2 * ((w - eye) ** 2).sum()
        loss.backward()
        opt.step()
    return w.detach()


def score(q, d, w):
    return (F.normalize(q @ w.T, dim=1) * d).sum(1)


if __name__ == "__main__":
    src, dst = sys.argv[1], sys.argv[2]
    rows = [json.loads(l) for l in open(src, encoding="utf-8") if l.strip()]
    dev = "cuda" if torch.cuda.is_available() else "cpu"
    q = embed([r["q"] for r in rows], "search_query: ").to(dev)
    d = embed([r["d"] for r in rows], "search_document: ").to(dev)
    y = torch.tensor([float(r["y"]) for r in rows], device=dev)
    perm = torch.randperm(len(rows), generator=torch.Generator().manual_seed(0)).to(dev)
    held, fit = perm[: max(len(rows) // 5, 1)], perm[max(len(rows) // 5, 1) :]
    w = train(q[fit], d[fit], y[fit])
    eye = torch.eye(q.shape[1], device=dev)
    before, after = auc(score(q[held], d[held], eye), y[held]), auc(score(q[held], d[held], w), y[held])
    fmt = lambda x: "n/a" if x is None else f"{x:.3f}"
    print(f"held-out AUC {fmt(before)} -> {fmt(after)} on {len(held)} pairs", flush=True)
    if before is not None and after is not None and after <= before:
        print("RANK_NO_GAIN")
        sys.exit(3)
    w = train(q, d, y)  # the held-out slice only judged the method; the shipped ranker learns from every pair
    flat = w.cpu().contiguous().view(-1).tolist()
    with open(dst + ".tmp", "wb") as out:
        out.write(struct.pack(f"<{len(flat)}f", *flat))
    os.replace(dst + ".tmp", dst)
    print("RANK_DONE")
