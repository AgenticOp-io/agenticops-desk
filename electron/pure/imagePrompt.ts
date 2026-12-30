// Art direction for generate_image. Image models follow concrete look words (materials, light, lens, palette)
// far better than "modern" or "clean", so each preset spells them out.

export const IMAGE_STYLES = {
  "editorial-3d":
    "Premium 3D editorial illustration, soft clay and frosted-glass materials with subtle subsurface glow, studio three-point lighting, gentle depth of field, rich but restrained palette, rendered in a polished Octane/Blender look like a top tech magazine cover.",
  isometric:
    "Detailed isometric 3D scene at a true 30-degree angle, crisp geometry, soft ambient occlusion, glowing accent lights, tidy composition with breathing room, high-end product-launch illustration quality.",
  "flat-vector":
    "Contemporary flat vector illustration with bold shapes, limited harmonious palette, subtle grain texture and soft long shadows, confident linework, in the style of a modern SaaS marketing site.",
  photoreal:
    "Photorealistic, shot on a full-frame camera with a 50mm lens at f/2.8, natural soft key light with rim light, true-to-life materials and reflections, shallow depth of field, professional commercial photography.",
  cinematic:
    "Cinematic concept art, dramatic volumetric lighting and atmospheric haze, teal-and-amber color grade, wide composition with strong foreground, midground and background layers, film still quality.",
  blueprint:
    "Technical blueprint aesthetic: deep navy background, fine white and cyan linework, annotated-looking construction lines without readable text, precise engineering drawing feel with a modern glow.",
} as const;

export type ImageStyle = keyof typeof IMAGE_STYLES;

const QUALITY = "Strong focal point, clear silhouette, balanced negative space, high detail, no watermark, no signature, no stray text or letters unless the prompt asks for them.";

export function artPrompt(prompt: string, style?: ImageStyle): string {
  return [prompt.trim(), style ? IMAGE_STYLES[style] : "", QUALITY].filter(Boolean).join("\n\n");
}

export type ImageSize = "1024x1024" | "1536x1024" | "1024x1536";

export function aspectOf(size: ImageSize): "1:1" | "3:2" | "2:3" {
  return size === "1536x1024" ? "3:2" : size === "1024x1536" ? "2:3" : "1:1";
}
