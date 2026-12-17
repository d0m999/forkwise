import { createContext, type CSSProperties } from 'react';
import type { WorkspaceAppearance } from '../../backend/src/mapping/workspace-appearance';
import type { AppearanceControlsProps } from './workspace-appearance';
import { useMessages } from './workspace-language';

export const DismissReadingLayout = createContext<(() => void) | null>(null);

const fonts = {
  system: 'system-ui, sans-serif',
  pingfang: '"PingFang SC", system-ui, sans-serif',
  song: '"Songti SC", SimSun, serif',
  kai: '"Kaiti SC", KaiTi, serif',
  helvetica: '"Helvetica Neue", Arial, sans-serif',
  georgia: 'Georgia, serif',
  times: '"Times New Roman", serif',
  mono: 'ui-monospace, Menlo, Consolas, monospace',
};

export function readingStyle(value?: WorkspaceAppearance) {
  return {
    '--reading-font': fonts[value?.bodyFont ?? 'system'],
    '--reading-size': (value?.bodySize ?? 16) + 'px',
    '--reading-height': (value?.bodyLineHeight ?? 28) + 'px',
  } as CSSProperties;
}

export function TypographyControls({ appearance: { value, save } }: AppearanceControlsProps) {
  const t = useMessages();
  return <div className="reading-controls">
    <label data-setting="bodyFont">{t.bodyFont}
      <select value={value?.bodyFont ?? 'system'} onChange={e => save({ bodyFont: e.target.value as keyof typeof fonts })}>
        {Object.entries(t.fontNames).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
      </select>
    </label>
    <label data-setting="bodySize">{t.bodySize}
      <select value={value?.bodySize ?? 16} onChange={e => save({ bodySize: Number(e.target.value) as NonNullable<WorkspaceAppearance['bodySize']> })}>
        {[14, 16, 18, 20, 22].map(size => <option key={size} value={size}>{size} px</option>)}
      </select>
    </label>
    <label data-setting="bodyLineHeight">{t.bodyLineHeight}
      <select value={value?.bodyLineHeight ?? 28} onChange={e => save({ bodyLineHeight: Number(e.target.value) as NonNullable<WorkspaceAppearance['bodyLineHeight']> })}>
        {[24, 28, 32, 36, 40].map(height => <option key={height} value={height}>{height} px</option>)}
      </select>
    </label>
    <label data-setting="boardWidth">{t.boardWidth}
      <select value={value?.boardWidth ?? 'standard'} onChange={e => save({ boardWidth: e.target.value === 'full' ? 'full' : 'standard' })}>
        <option value="standard">{t.standardWidth}</option><option value="full">{t.fullWidth}</option>
      </select>
    </label>
  </div>;
}

export function BoardSettings({ appearance }: AppearanceControlsProps) {
  const t = useMessages();
  if (appearance.issue === 'denied') return <p>{t.denied}</p>;
  if (appearance.issue === 'read') return <p role="alert">{t.readFailed} <button type="button" onClick={appearance.retry}>{t.retry}</button></p>;
  if (!appearance.value) return <p>{t.loading}</p>;
  const { value, save } = appearance;
  return <>
    <section>
      <h4>{t.reading}</h4>
      <TypographyControls appearance={appearance} />
      <div className="reading-preview" style={readingStyle(appearance.value)} data-width={appearance.value.boardWidth ?? 'standard'}>
        <p>毛利率有望回升吗？</p>
        <p>2026 Q1 · Gross margin<br />原材料成本下降后，下一季度的销售结构也值得关注。</p>
      </div>
    </section>
    <section>
      <h4>{t.codeBlocks}</h4>
      <button type="button" className="settings-tooltips" data-setting="codeNumbers" role="switch"
        aria-label={t.codeNumbers} aria-checked={value.codeNumbers ?? false}
        onClick={() => save({ codeNumbers: !value.codeNumbers })}>
        {t.codeNumbers}<span>{value.codeNumbers ? t.on : t.off}</span>
      </button>
      <div className="reading-controls">
        <label data-setting="codeSize">{t.codeSize}
          <select value={value.codeSize ?? 14} onChange={e => save({ codeSize: Number(e.target.value) as NonNullable<WorkspaceAppearance['codeSize']> })}>
            {[12, 14, 16, 18, 20].map(size => <option key={size} value={size}>{size} px</option>)}
          </select>
        </label>
        <label data-setting="codeTab">{t.codeTab}
          <select value={value.codeTab ?? 2} onChange={e => save({ codeTab: e.target.value === '4' ? 4 : 2 })}>
            {[2, 4].map(count => <option key={count} value={count}>{count} {t.spaces}</option>)}
          </select>
        </label>
      </div>
    </section>
  </>;
}
