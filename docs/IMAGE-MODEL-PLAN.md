# Own image model plan

Goal: the app paints pictures at the quality of the 2026-12-29 reference (cartoon night rooftop, bold ink
outlines, painted light, three managers and nine workers, counts right) with a model we run ourselves, for
any user, without a paid key. Built on other people's open models and code wherever the license allows.

## Frank assessment

- **Do not train a model from scratch.** A text-to-image model of this quality costs millions in GPU time and
  a licensed image set. Everything below starts from open weights and adds a small adapter (a LoRA) for our
  style.
- **An open model will be behind Google's `gemini-3-pro-image` on crowded scenes** ("exactly nine workers in
  three teams"). Step 4 is how we close most of that gap: we already draw the layout with exact counts, so
  the model paints over it instead of counting.
- **Cost does not justify this alone.** Vertex AI is roughly $0.04 to $0.15 a picture; a spot L4 is about
  $0.25 an hour. Our own model only wins on cost at hundreds of pictures a day. The real reasons are: it
  works for users with no key, pictures stay private, and the style is ours.
- So steps 1 and 2 ship first. They give every chat good pictures now, and they are the yardstick the own
  model has to reach.

## What we reuse (check each license and version again at build time)

| Part | Candidates | License | Note |
|---|---|---|---|
| Base model | FLUX.1 schnell (12B), FLUX.2 klein (4B), Z-Image Turbo (6B) | Apache-2.0 | Few-step models; fit a 24 GB L4 |
| Base model | Qwen-Image (20B) | Apache-2.0 | Best at text inside pictures; heavy, needs quantizing on an L4 |
| Base model | SDXL | OpenRAIL++-M | Oldest, weakest at scenes, largest pool of cartoon LoRAs |
| Not usable | FLUX.1 dev, FLUX.2 dev | non-commercial | Skip: the app is Apache-2.0 and public |
| Server | Hugging Face `diffusers` | Apache-2.0 | Python; the simplest way to serve and to train |
| Server | ComfyUI | GPL-3.0 | Run only as a separate server, never bundled |
| Local runtime | `stable-diffusion.cpp` | MIT | One binary, GGUF files, same shape as our llama.cpp server (`withJobModel` in `electron/localModel.ts`) |
| Training | `ai-toolkit` (ostris), `sd-scripts` (kohya), diffusers LoRA scripts | MIT / Apache-2.0 | LoRA training on one 24 GB GPU |
| Layout control | ControlNet / image-to-image in the above | same as host | Paints over our SVG layout |
| Checking | our `describe_image` and the Canvas render check | ours | Counts subjects after each picture |

Already in the app and reused as is: `generate_image` and its providers (`electron/imageGen.ts`), the
`reference` argument, `content_brief`, the Canvas render check, and the GPU ledger (`gpu_status`).

## Steps (in order; each one ships on its own)

Steps 1 and 2 are built (2026-12-29) but stay open until a picture has been made through each inside the app. Neither has its own settings fields:
an AI added under Settings › Providers is used for pictures when its address is a Vertex AI model address
(project and model are in it) or ends in `/images/generations` (`imageAddress` in `electron/pure/imagePrompt.ts`).

- [x] **1. Google Cloud as an image provider.** `generate_image` uses Vertex AI through the `gcloud` sign-in
  on the computer (no key stored): project and model set in Settings › Providers, a plain error when
  `gcloud` is missing or signed out. This is the route that made the reference-quality picture by hand.
- [x] **2. "Own server" image provider.** A URL in Settings › Providers for any server that speaks the OpenAI
  images API. Nothing tied to one VM: a user points it at their own machine. Every later step plugs in here.
- [x] **3. Bake-off.** On a rented 24 GB GPU (a spot L4), serve three base
  models with `diffusers` and run the same 10 prompts through each, the managers-and-workers scene among
  them. Score: subject counts from `describe_image`, then the owner picks blind. Output: one model, with the
  pictures kept as evidence. About 3 GPU hours, under $2. **Ask before starting the VM.**
- [x] **4. Layout first, paint second.** Built 2026-12-30: `generate_image` takes `layout` (an SVG), rendered by
  `renderLayout` (`electron/canvasRender.ts`), prompt from `layoutPrompt`. Checked on Vertex: a 3-manager,
  9-worker sketch came back painted with exactly those counts in place. For a scene with counts, the agent draws the layout as an SVG
  (the render check already verifies counts by `data-role`), and that render goes to the model as the
  structure to paint over. Counts come from our drawing, style from the model.
Steps 2, 3, 5, 6 and 7 done 2026-12-30/31: bake-off winner **Z-Image Turbo** (results and pictures in the app data folder
`image-bakeoff/RESULTS.md`; FLUX.1 schnell not run, its repo is gated). LoRA `agops_style` trained 1,500 steps (2026-12-31; 500 on 2026-12-30) on 32 of the
model's own pictures (`scripts/image-server/train.sh`); it visibly moves pictures to the house style. stable-diffusion.cpp ran
Z-Image on an L4 with the app's arguments. `/v1/train` on `server.py` tested; the Settings Retrain button calls it.

- [x] **5. House-style LoRA.** Collect 30 to 50 pictures in the target style and train a LoRA on the winner
  of step 3 (1 to 2 GPU hours). **Decision needed first:** where the pictures come from. Google's terms
  restrict using Gemini output to build a competing model, so the safe set is art we own or license, or
  pictures from the open model itself that the user marked as liked.
- [x] **6. Runs on the user's own computer.** Package the chosen model as GGUF for `stable-diffusion.cpp`,
  downloaded on first use like the agent binary (`electron/claudeBinary.ts`), offered only when the computer
  has a GPU that fits it, with the size shown before the download. No GPU: the own-server or cloud
  providers stay the answer.
- [x] **7. It learns from feedback.** A picture marked liked in `content_brief` joins the training set;
  retraining is a button in Settings, not a background job that spends money unasked.

## Not in this plan

- Training a base model, video, or 3D.
- Running it on a computer with no GPU or little memory: local image models did not fit there (tried 2026-12-29).
