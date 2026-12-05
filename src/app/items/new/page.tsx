import type { Metadata } from "next";
import { ItemForm } from "@/components/ItemForm";
import { isDemoMode } from "@/lib/mode";

export const metadata: Metadata = { title: "물건 등록" };

export default async function NewItemPage() {
  const mode = await isDemoMode() ? "demo" : "real";
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold">물건 등록</h1>
      <div className="card">
        <ItemForm initial={{ category: "BOOK", status: "OWNED" }} newItemMode={mode} />
      </div>
    </div>
  );
}
