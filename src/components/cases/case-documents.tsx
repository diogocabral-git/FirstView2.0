"use client";

// Documentos de um chargeback: provas (PDFs da Drive, prints, emails…), cada um com o tipo de prova,
// o link e, se quiserem, o texto colado do documento para se ler aqui mesmo.

import { useState } from "react";
import { ExternalLink, FileText, Pencil, Plus, Trash2, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { askConfirm } from "@/components/ui/dialog";
import { documentsOf, documentsToString, type CaseDocument } from "@/lib/chargebacks";
import type { CaseConfig, CaseRecord } from "@/lib/cases";

const inputCls = "w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary";
const stamp = (iso: string) => new Date(iso).toLocaleString("pt-PT", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Lisbon" });
const uid = () => Math.random().toString(36).slice(2, 10);

export function CaseDocuments({ config, record, username, readOnly, onSave, onFill }: {
  config: CaseConfig;
  record: CaseRecord;
  username: string | null;
  readOnly?: boolean;
  /** Grava a lista nova de documentos e escreve uma linha no histórico. */
  onSave: (documents: string | null, logText: string) => void;
  /** Preenche os campos vazios do caso a partir do texto de um documento. */
  onFill?: (text: string) => void;
}) {
  const docs = documentsOf(record.documents);
  const categories = config.fields.find((f) => f.key === "evidence")?.options ?? ["Outro"];
  const [editing, setEditing] = useState<CaseDocument | "new" | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  const save = (d: CaseDocument, fill: boolean) => {
    const exists = docs.some((x) => x.id === d.id);
    const next = exists ? docs.map((x) => (x.id === d.id ? d : x)) : [...docs, d];
    onSave(documentsToString(next), `${exists ? "Documento alterado" : "Documento adicionado"}: ${d.name} (${d.category})`);
    if (fill && d.text && onFill) onFill(d.text);
    setEditing(null);
  };
  const remove = async (d: CaseDocument) => {
    if (!(await askConfirm({ tone: "danger", title: "Apagar este documento?", body: `"${d.name}" sai da lista de provas deste ${config.item}. O ficheiro na Drive não é apagado.` }))) return;
    onSave(documentsToString(docs.filter((x) => x.id !== d.id)), `Documento apagado: ${d.name}`);
  };

  // Por tipo de prova, pela ordem das opções.
  const grouped = categories.map((c) => ({ c, items: docs.filter((d) => d.category === c) })).filter((g) => g.items.length);
  const other = docs.filter((d) => !categories.includes(d.category));
  if (other.length) grouped.push({ c: "Outros", items: other });

  return (
    <div>
      <div className="mb-2 flex items-center justify-between gap-3">
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Documentos <span className="normal-case">({docs.length})</span></p>
        {!readOnly && !editing && (
          <button onClick={() => setEditing("new")} className="flex items-center gap-1 rounded-lg border border-border px-2.5 py-1 text-sm hover:bg-muted"><Plus className="size-4" /> Adicionar documento</button>
        )}
      </div>
      {editing && <DocForm initial={editing === "new" ? null : editing} categories={categories} username={username} canFill={!!onFill} onCancel={() => setEditing(null)} onSave={save} />}
      {docs.length === 0 && !editing && (
        <p className="rounded-lg border border-dashed border-border px-3 py-4 text-sm text-muted-foreground">
          Ainda sem documentos. Adiciona as provas deste caso (link da Drive e, se quiseres, o texto do PDF) para ficarem todas juntas aqui.
        </p>
      )}
      <div className="space-y-3">
        {grouped.map((g) => (
          <div key={g.c}>
            <p className="mb-1 text-xs text-muted-foreground">{g.c}</p>
            <ul className="divide-y divide-border rounded-lg border border-border">
              {g.items.map((d) => (
                <li key={d.id} className="px-3 py-2.5 text-sm">
                  <div className="flex items-start gap-3">
                    <FileText className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                    <div className="min-w-0 flex-1">
                      <p className="font-medium">{d.name}</p>
                      <p className="text-xs text-muted-foreground">
                        {stamp(d.updatedAt ?? d.addedAt)}{d.addedBy ? ` · ${d.addedBy}` : ""}{d.notes ? ` · ${d.notes}` : ""}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      {d.text && (
                        <button onClick={() => setOpen(open === d.id ? null : d.id)} className={cn("rounded-md px-2 py-1 text-xs hover:bg-muted", open === d.id && "bg-muted")}>{open === d.id ? "Fechar" : "Ver texto"}</button>
                      )}
                      {d.url && (
                        <a href={d.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-primary hover:bg-muted">Abrir <ExternalLink className="size-3" /></a>
                      )}
                      {!readOnly && (
                        <>
                          <button aria-label="Alterar" onClick={() => setEditing(d)} className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"><Pencil className="size-3.5" /></button>
                          <button aria-label="Apagar" onClick={() => remove(d)} className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-red-400"><Trash2 className="size-3.5" /></button>
                        </>
                      )}
                    </div>
                  </div>
                  {open === d.id && d.text && (
                    <pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap rounded-md bg-background p-3 font-sans text-xs text-muted-foreground">{d.text}</pre>
                  )}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </div>
  );
}

function DocForm({ initial, categories, username, canFill, onSave, onCancel }: {
  initial: CaseDocument | null;
  categories: string[];
  username: string | null;
  canFill: boolean;
  onSave: (d: CaseDocument, fill: boolean) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [category, setCategory] = useState(initial?.category ?? categories[0]);
  const [url, setUrl] = useState(initial?.url ?? "");
  const [text, setText] = useState(initial?.text ?? "");
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [fill, setFill] = useState(!initial);
  const urlOk = !url.trim() || /^https?:\/\//i.test(url.trim());
  const valid = name.trim() && urlOk && (url.trim() || text.trim());
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!valid) return;
        const now = new Date().toISOString();
        onSave({
          id: initial?.id ?? uid(),
          name: name.trim(),
          category,
          url: url.trim() || undefined,
          text: text.trim() || undefined,
          notes: notes.trim() || undefined,
          addedAt: initial?.addedAt ?? now,
          addedBy: initial?.addedBy ?? username,
          ...(initial ? { updatedAt: now } : {}),
        }, fill);
      }}
      className="mb-3 space-y-3 rounded-lg border border-border bg-background/40 p-3"
    >
      <div className="flex items-center justify-between">
        <p className="text-sm font-medium">{initial ? "Alterar documento" : "Novo documento"}</p>
        <button type="button" aria-label="Fechar" onClick={onCancel} className="rounded-md p-1 text-muted-foreground hover:bg-muted"><X className="size-4" /></button>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-sm"><span className="text-muted-foreground">Nome *</span><input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Histórico de emails" className={inputCls} /></label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-muted-foreground">Tipo de prova</span>
          <select value={category} onChange={(e) => setCategory(e.target.value)} className={inputCls}>{categories.map((c) => <option key={c}>{c}</option>)}</select>
        </label>
        <label className="flex flex-col gap-1 text-sm sm:col-span-2"><span className="text-muted-foreground">Link (Drive, Shopify…)</span><input type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://drive.google.com/…" className={cn(inputCls, !urlOk && "border-red-500")} /></label>
        <label className="flex flex-col gap-1 text-sm sm:col-span-2">
          <span className="text-muted-foreground">Texto do documento (opcional: abre o PDF, Ctrl+A, Ctrl+C e cola aqui)</span>
          <textarea rows={4} value={text} onChange={(e) => setText(e.target.value)} className={inputCls} />
        </label>
        <label className="flex flex-col gap-1 text-sm sm:col-span-2"><span className="text-muted-foreground">Notas</span><input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Ex.: enviado ao Shopify a 3/12" className={inputCls} /></label>
      </div>
      {canFill && text.trim() && (
        <label className="flex items-center gap-2 text-sm text-muted-foreground">
          <input type="checkbox" checked={fill} onChange={(e) => setFill(e.target.checked)} /> Preencher os campos vazios do caso com o que estiver neste texto
        </label>
      )}
      <div className="flex items-center gap-2">
        <button disabled={!valid} className="rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground disabled:opacity-50">Guardar documento</button>
        <button type="button" onClick={onCancel} className="rounded-lg px-3 py-1.5 text-sm text-muted-foreground hover:bg-muted">Cancelar</button>
        {!valid && <span className="text-xs text-muted-foreground">Precisa de nome e de um link ou do texto.</span>}
      </div>
    </form>
  );
}
