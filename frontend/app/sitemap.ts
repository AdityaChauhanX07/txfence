import type { MetadataRoute } from "next";
import { DOC_PAGES } from "@/lib/docs";

export const dynamic = "force-static";

export default function sitemap(): MetadataRoute.Sitemap {
  const paths = ["", "/docs", ...DOC_PAGES.map((page) => `/docs/${page}`), "/playground", "/pricing"];
  return paths.map((path) => ({ url: `https://txfence.vercel.app${path}`, lastModified: new Date() }));
}
