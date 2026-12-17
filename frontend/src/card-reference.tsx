import { useResearchError, useResearchText } from './research-language';
import { useMessages } from './workspace-language';
import { useRef, useState, type FormEvent } from "react";
import { parsePdfSegmentReference } from "../../backend/src/mapping/card-reference";
import type { PdfSegmentResult } from "../../backend/src/mapping/pdf-segment-contracts";
import { api } from "./api";
import { openCardAttachment } from "./card-attachments";
import "./card-reference.css";

export function CardReference({
  disabled,
  onOpen,
}: {
  disabled: boolean;
  onOpen: (reference: string, valid: () => boolean) => Promise<void>;
}) {
  const feedback = useResearchError();
  const ui = useResearchText();
  const t = useMessages();
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const request = useRef<AbortController | null>(null);
  const [reference, setReference] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [pdf, setPdf] = useState<{ projectId: string; result: PdfSegmentResult }>();

  function close() {
    request.current?.abort();
    request.current = null;
    dialog.current?.close();
    setPending(false);
    setReference("");
    setError("");
    setPdf(undefined);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = reference.trim();
    if (!value || request.current || disabled) return;
    const controller = new AbortController();
    request.current = controller;
    const valid = () => !controller.signal.aborted && !!dialog.current?.open;
    setPending(true);
    setError("");
    try {
      if (value.startsWith('forkwise:pdf/') && value.includes('#')) {
        const { projectId } = parsePdfSegmentReference(value);
        const result = await api.readPdfSegment(projectId, { reference: value }, controller.signal);
        if (valid()) setPdf({ projectId, result });
        return;
      }
      await onOpen(value, valid);
      if (valid()) close();
    } catch (failure) {
      if (valid()) setError(failure instanceof Error ? failure.message : "无法打开卡片引用，请重试");
    } finally {
      if (request.current === controller) {
        request.current = null;
        setPending(false);
      }
    }
  }

  async function openPdfPage() {
    if (!pdf) return;
    const { projectId, result: { assetId, page, version } } = pdf;
    const opened = window.open('', '_blank');
    const outcome = await openCardAttachment({ projectId, assetId, page, version, origin: location.origin, opened });
    if (!outcome.ok) setError(outcome.message);
  }

  return (
    <>
      <button type="button" className="topbar-reference" data-workspace-required aria-label={t.openReference} disabled={disabled} aria-haspopup="dialog" onClick={() => {
        dialog.current?.showModal();
        input.current?.focus();
      }}><span className="topbar-full-label">{t.openReference}</span><span className="topbar-short-label">{t.reference}</span></button>
      <dialog ref={dialog} className="card-reference-dialog" aria-labelledby="card-reference-title"
        onCancel={event => { event.preventDefault(); close(); }}
        onKeyDown={event => event.stopPropagation()}>
        <form onSubmit={event => void submit(event)}>
          <h2 id="card-reference-title">{t.openReference}</h2>
          <p id="card-reference-hint">{ui("可粘贴卡片、PDF 或其他画布对象的引用。")}</p>
          <label htmlFor="card-reference-input">{ui("卡片引用")}</label>
          <input id="card-reference-input" ref={input} value={reference}
            autoComplete="off" spellCheck={false} readOnly={pending} aria-describedby="card-reference-hint"
            onChange={event => { setReference(event.target.value); setError(""); setPdf(undefined); }} />
          {pdf && <section aria-label={ui("PDF 页段核对")}>
            <p>{pdf.result.name} {ui("· 第")} {pdf.result.page} {ui("页 · UTF-16 [")}{pdf.result.range.start}, {pdf.result.range.end})</p>
            <p>{ui("原件版本")} {pdf.result.version}</p>
            <blockquote className="card-reference-excerpt">{pdf.result.text}</blockquote>
            <button type="button" onClick={() => void openPdfPage()}>{ui("在浏览器打开原件第")} {pdf.result.page} {ui("页")}</button>
          </section>}
          {error && <p role="alert">{feedback(error)}</p>}
          <footer>
            <button type="button" onClick={close}>{ui("取消")}</button>
            <button type="submit" disabled={disabled || pending || !reference.trim()}>
              {pending ? ui("正在打开…") : ui("打开")}
            </button>
          </footer>
        </form>
      </dialog>
    </>
  );
}
