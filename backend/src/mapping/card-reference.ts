import { DomainError } from '../domain/errors.js';

export function formatCardReference(projectId: string, cardId: string) {
  return `forkwise:card/${encodeURIComponent(projectId)}/${encodeURIComponent(cardId)}`;
}

export function parseCardReference(reference: string | undefined) {
  const [prefix, encodedProjectId, encodedCardId, extra] = reference?.split('/') ?? [];
  if (prefix === 'forkwise:card' && encodedProjectId && encodedCardId && extra === undefined) {
    try {
      const projectId = decodeURIComponent(encodedProjectId);
      const cardId = decodeURIComponent(encodedCardId);
      if (projectId.length <= 160 && cardId.length <= 160 &&
          encodeURIComponent(projectId) === encodedProjectId && encodeURIComponent(cardId) === encodedCardId) {
        return { projectId, cardId };
      }
    } catch {
      // 无效的 URI 转义或字符编码。
    }
  }
  throw new DomainError('INVALID_CARD_REFERENCE', '卡片引用格式无效', 400);
}
