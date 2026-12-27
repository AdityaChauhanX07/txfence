import { importPage } from "nextra/pages";
import { DOC_PAGES } from "@/lib/docs";
import { useMDXComponents } from "../../../mdx-components";

export function generateStaticParams() {
  return [{ slug: [] }, ...DOC_PAGES.map((page) => ({ slug: [page] }))];
}

export async function generateMetadata(props: {
  params: Promise<{ slug?: string[] }>;
}) {
  const params = await props.params;
  try {
    const { metadata } = await importPage(["docs", ...(params.slug ?? [])]);
    return metadata;
  } catch {
    return {};
  }
}

const Wrapper = useMDXComponents().wrapper;

export default async function Page(props: {
  params: Promise<{ slug?: string[] }>;
}) {
  const params = await props.params;
  const result = await importPage(["docs", ...(params.slug ?? [])]);
  const { default: MDXContent, toc, metadata, sourceCode } = result;
  return (
    <Wrapper toc={toc} metadata={metadata} sourceCode={sourceCode}>
      <MDXContent params={params} />
    </Wrapper>
  );
}
