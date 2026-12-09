"use client";

// Documentos de um chargeback: provas (PDFs da Drive, prints, emails…), cada um com o tipo de prova,
// o link e, se quiserem, o texto colado do documento para se ler aqui mesmo.

import { useRef, useState } from "react";
import { Download, ExternalLink, FileText, Loader2, Paperclip, Pencil, Plus, Trash2, Upload, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { activeStoreId } from "@/lib/store";
import { createClient } from "@/lib/supabase/client";
import { askConfirm } from "@/components/ui/dialog";
import { documentsOf, documentsToString, type CaseDocument } from "@/lib/chargebacks";
import type { CaseConfig, CaseRecord } from "@/lib/cases";

const inputCls = "w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary";
const stamp = (iso: string) => new Date(iso).toLocaleString("pt-PT", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Lisbon" });
const uid = () => Math.random().toString(36).slice(2, 10);
const MAX_MB = 25;
const size = (b: number) => (b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1024 / 1024).toFixed(1).replace(".", ",")} MB`);

type StoredFile = NonNullable<CaseDocument["file"]>;
const fileHref = (path: string, download = false) =>
  `/api/cases/files?store=${encodeURIComponent(activeStoreId())}&path=${encodeURIComponent(path)}${download ? "&download=1" : ""}`;

/** Envia o ficheiro direto para o Storage (link assinado pedido ao servidor). */
async function uploadFile(caseId: string, file: File): Promise<StoredFile> {
  const res = await fetch(`/api/cases/files?store=${encodeURIComponent(activeStoreId())}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ caseId, name: file.name, size: file.size }),
  });
  const body = (await res.json().catch(() => ({}))) as { path?: string; token?: string; bucket?: string; error?: string };
  if (!res.ok || !body.path || !body.token || !body.bucket) throw new Error(body.error ?? "Não consegui preparar o envio.");
  const { error } = await createClient().storage.from(body.bucket).uploadToSignedUrl(body.path, body.token, file, { contentType: file.type || "application/octet-stream" });
  if (error) throw new Error(`O envio falhou (${error.message}).`);
  return { path: body.path, name: file.name, size: file.size, type: file.type };
}
const deleteFile = (path: string) => void fetch(fileHref(path), { method: "DELETE" }).catch(() => {});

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
    const old = docs.find((x) => x.id === d.id)?.file;
    if (old && old.path !== d.file?.path) deleteFile(old.path);
    const next = exists ? docs.map((x) => (x.id === d.id ? d : x)) : [...docs, d];
    onSave(documentsToString(next), `${exists ? "Documento alterado" : "Documento adicionado"}: ${d.name} (${d.category})`);
    if (fill && d.text && onFill) onFill(d.text);
    setEditing(null);
  };
  const remove = async (d: CaseDocument) => {
    if (!(await askConfirm({ tone: "danger", title: "Apagar este documento?", body: d.file ? `"${d.name}" e o ficheiro carregado são apagados deste ${config.item}.` : `"${d.name}" sai da lista de provas deste ${config.item}. O ficheiro na Drive não é apagado.` }))) return;
    if (d.file) deleteFile(d.file.path);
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
      {editing && <DocForm caseId={record.id} initial={editing === "new" ? null : editing} categories={categories} username={username} canFill={!!onFill} onCancel={() => setEditing(null)} onSave={save} />}
      {docs.length === 0 && !editing && (
        <p className="rounded-lg border border-dashed border-border px-3 py-4 text-sm text-muted-foreground">
          Ainda sem documentos. Adiciona as provas deste caso (ficheiros do computador, links da Drive ou o texto do PDF) para ficarem todas juntas aqui.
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
                    {d.file ? <Paperclip className="mt-0.5 size-4 shrink-0 text-muted-foreground" /> : <FileText className="mt-0.5 size-4 shrink-0 text-muted-foreground" />}
                    <div className="min-w-0 flex-1">
                      <p className="font-medium">{d.name}</p>
                      <p className="text-xs text-muted-foreground">
                        {d.file ? `${d.file.name} (${size(d.file.size)}) · ` : ""}{stamp(d.updatedAt ?? d.addedAt)}{d.addedBy ? ` · ${d.addedBy}` : ""}{d.notes ? ` · ${d.notes}` : ""}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      {d.text && (
                        <button onClick={() => setOpen(open === d.id ? null : d.id)} className={cn("rounded-md px-2 py-1 text-xs hover:bg-muted", open === d.id && "bg-muted")}>{open === d.id ? "Fechar" : "Ver texto"}</button>
                      )}
                      {d.file && (
                        <>
                          <a href={fileHref(d.file.path)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-primary hover:bg-muted">Abrir <ExternalLink className="size-3" /></a>
                          <a href={fileHref(d.file.path, true)} aria-label="Descarregar" className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"><Download className="size-3.5" /></a>
                        </>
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

function DocForm({ caseId, initial, categories, username, canFill, onSave, onCancel }: {
  caseId: string;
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
  const [file, setFile] = useState<File | null>(null);
  const [keepFile, setKeepFile] = useState<StoredFile | undefined>(initial?.file);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [drag, setDrag] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const urlOk = !url.trim() || /^https?:\/\//i.test(url.trim());
  const valid = name.trim() && urlOk && (url.trim() || text.trim() || file || keepFile);
  const pick = (f: File | undefined | null) => {
    if (!f) return;
    if (f.size > MAX_MB * 1024 * 1024) return setErr(`"${f.name}" tem mais de ${MAX_MB} MB.`);
    setErr(null);
    setFile(f);
    if (!name.trim()) setName(f.name.replace(/\.[^.]+$/, ""));
  };
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        if (!valid || busy) return;
        let stored = keepFile;
        if (file) {
          setBusy(true);
          setErr(null);
          try {
            stored = await uploadFile(caseId, file);
          } catch (x) {
            setBusy(false);
            return setErr(x instanceof Error ? x.message : "O envio falhou.");
          }
          setBusy(false);
        }
        const now = new Date().toISOString();
        onSave({
          id: initial?.id ?? uid(),
          name: name.trim(),
          category,
          url: url.trim() || undefined,
          file: stored,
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
        <div className="flex flex-col gap-1 text-sm sm:col-span-2">
          <span className="text-muted-foreground">Ficheiro do computador (PDF, imagem, email… até {MAX_MB} MB)</span>
          <input ref={picker} type="file" className="hidden" onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ""; }} />
          {file || keepFile ? (
            <div className="flex items-center gap-2 rounded-lg border border-border px-3 py-2">
              <Paperclip className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate">{file ? file.name : keepFile!.name} <span className="text-xs text-muted-foreground">({size(file ? file.size : keepFile!.size)}{file ? ", por enviar" : ""})</span></span>
              <button type="button" onClick={() => picker.current?.click()} className="rounded-md px-2 py-1 text-xs hover:bg-muted">Trocar</button>
              <button type="button" aria-label="Tirar ficheiro" onClick={() => { setFile(null); setKeepFile(undefined); }} className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-red-400"><X className="size-3.5" /></button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => picker.current?.click()}
              onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
              onDragLeave={() => setDrag(false)}
              onDrop={(e) => { e.preventDefault(); setDrag(false); pick(e.dataTransfer.files?.[0]); }}
              className={cn("flex items-center justify-center gap-2 rounded-lg border border-dashed border-border px-3 py-4 text-muted-foreground hover:border-primary hover:text-foreground", drag && "border-primary bg-primary/10 text-foreground")}
            >
              <Upload className="size-4" /> Escolher ficheiro ou arrastar para aqui
            </button>
          )}
        </div>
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
        <button disabled={!valid || busy} className="flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground disabled:opacity-50">
          {busy && <Loader2 className="size-3.5 animate-spin" />} {busy ? "A enviar…" : "Guardar documento"}
        </button>
        <button type="button" onClick={onCancel} className="rounded-lg px-3 py-1.5 text-sm text-muted-foreground hover:bg-muted">Cancelar</button>
        {err ? <span className="text-xs text-red-400">{err}</span> : !valid && <span className="text-xs text-muted-foreground">Precisa de nome e de um ficheiro, link ou texto.</span>}
      </div>
    </form>
  );
}
