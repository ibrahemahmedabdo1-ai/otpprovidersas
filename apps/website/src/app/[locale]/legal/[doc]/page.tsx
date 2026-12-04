import { notFound } from "next/navigation";

// Legal copy remains an internal draft until reviewed and explicitly published by an authorized administrator.
export const dynamicParams = false;
export function generateStaticParams() { return []; }

export default function LegalDraftsArePrivate(): never {
  notFound();
}
