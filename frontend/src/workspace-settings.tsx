import { useLayoutEffect, useState, type RefObject } from 'react';
import { AppearanceControls, AppearanceSaveError, CheckIcon, type AppearanceControlsProps } from './workspace-appearance';
import './workspace-settings.css';

function PrivacyNotice() {
  return <>
    <p>研究资料和历史记录保存在本机。打开设置不会发送材料，也不会授权任何任务。</p>
    <section>
      <h4>由谁处理，发送什么</h4>
      <p>卡片整理使用 OpenAI Responses API，只发送本次勾选的标题和正文文字，用于生成整理候选。项目、卡片和正文块的内部编号留在本机。</p>
      <p>使用 OpenAI API 单段问答时，发送本次提问和你授权的段落。向外部 Codex 会话发送提问和材料时，请另行核对目标会话与本轮材料清单。</p>
      <p>公开查证通过 SEC EDGAR 核对财务事实。查询只向 SEC 发送企业编号（CIK）和已配置的联系标识，卡片内容留在本机。</p>
    </section>
    <section>
      <h4>每次任务单独授权</h4>
      <p>发送前，请核对处理方、用途、选定范围和适用的留存政策。只发送本次任务必需的内容，不自动上传整个资料库或无关项目。</p>
      <p>见岔还须核验供应商对目标项目适用的企业或 API 数据处理条款、不训练承诺和留存政策。供应商通过核验后，每次发送仍需你授权。</p>
    </section>
    <section>
      <h4>OpenAI 如何保留数据</h4>
      <p>整理任务要求关闭数据共享。零数据留存（ZDR）可选。未启用时，按标准政策，OpenAI 可能为滥用监测保留选定文字和模型回复，通常最多 30 天，法律等例外依适用政策处理。</p>
      <p>整理请求使用 <code>store: false</code>，只关闭供后续取回的响应存储，仍可能有上述监测留存。</p>
      <p className="settings-policies">
        <a href="https://openai.com/policies/services-agreement/" target="_blank" rel="noreferrer">OpenAI Services Agreement §4.2</a>
        <a href="https://developers.openai.com/api/docs/guides/your-data" target="_blank" rel="noreferrer">OpenAI API 数据控制</a>
      </p>
    </section>
    <section>
      <h4>单次任务记录</h4>
      <p>用量和费用可在对应任务记录中查看。未报告的费用为未知。</p>
    </section>
  </>;
}

// 只登记已接通的页面。每组直接列出页面，宽窄布局共用同一份分类和选中项。
const groups = [
  { label: '工作台', pages: [
    { id: 'privacy', label: 'AI 与隐私说明', Content: PrivacyNotice },
    { id: 'appearance', label: '外观', Content: AppearanceControls },
  ] },
];
const pages = groups.flatMap(group => group.pages);

export function WorkspaceSettings({ dialog, narrow, close, quick, appearance }: AppearanceControlsProps & {
  quick: boolean;
  narrow: boolean;
  dialog: RefObject<HTMLDialogElement | null>;
  close: () => void;
}) {
  const [current, setCurrent] = useState(pages[0]!);
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, [dialog]);

  useLayoutEffect(() => {
    // 跨断点卸载原分类控件时，焦点随当前页转到新的分类控件。
    const element = dialog.current!;
    if (!element.contains(document.activeElement)) {
      element.querySelector<HTMLElement>('nav [aria-current], select')?.focus({ preventScroll: true });
    }
  }, [dialog, narrow]);

  function requestClose() {
    dialog.current?.close();
    close();
  }

  return <dialog ref={dialog} className="workspace-settings" data-quick={quick || undefined} data-project-navigation aria-labelledby="settings-title"
    onCancel={event => { event.preventDefault(); requestClose(); }}
    onKeyDown={event => {
      if (event.key !== 'Tab') return;
      const stops = [...event.currentTarget.querySelectorAll<HTMLElement>('button:enabled, select:enabled, a[href], [tabindex="0"]')]
        .filter(node => node.getClientRects().length);
      const first = stops[0], last = stops.at(-1);
      if (event.target === (event.shiftKey ? first : last)) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
    }}>
    <header>
      <h2 id="settings-title">{quick ? '偏好设置' : '设置'}</h2>
      <button type="button" onClick={requestClose}>关闭</button>
      <AppearanceSaveError appearance={appearance} />
    </header>
    {quick ? <div className="quick-appearance"><AppearanceControls appearance={appearance} /></div> : <>
      {!narrow ? <nav aria-label="设置分类">
        {groups.map(group => <section key={group.label}>
          <h3>{group.label}</h3>
          {group.pages.map(page => <button key={page.id} type="button" aria-current={page === current ? 'page' : undefined}
            onClick={() => setCurrent(page)}>{page.label}{page === current && <CheckIcon />}</button>)}
        </section>)}
      </nav> : <select aria-label="设置分类" value={current.id}
        onChange={event => setCurrent(pages.find(page => page.id === event.target.value)!)}>
        {groups.map(group => <optgroup key={group.label} label={group.label}>
          {group.pages.map(page => <option key={page.id} value={page.id}>{page.label}</option>)}
        </optgroup>)}
      </select>}
      <article key={current.id} tabIndex={0} aria-labelledby="settings-page">
        <h3 id="settings-page">{current.label}</h3>
        <current.Content appearance={appearance} />
      </article>
    </>}
  </dialog>;
}
