import { notFound } from "next/navigation";

// Unknown addresses under a language show that language's 404 page.
export default function Unknown(): never {
  notFound();
}
