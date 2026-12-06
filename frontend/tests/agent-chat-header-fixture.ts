import { expect, type Locator } from '@playwright/test';

export function conversationSwitcher(chat: Locator) {
  return chat.getByRole('button', { name: '对话列表', exact: true });
}

export async function openConversationList(chat: Locator) {
  const trigger = conversationSwitcher(chat);
  if (await trigger.getAttribute('aria-expanded') !== 'true') await trigger.click();
  const list = chat.getByRole('region', { name: '对话列表', exact: true });
  await expect(list).toBeVisible();
  return list;
}

export function conversationOption(list: Locator, id: string) {
  return list.getByRole('button').and(list.locator(`[data-conversation-id=${JSON.stringify(id)}]`));
}

export async function chooseConversation(chat: Locator, id: string) {
  const list = await openConversationList(chat);
  await conversationOption(list, id).click();
}

export async function chooseConversationScope(chat: Locator, scope: string | { label: string } | { value: string }) {
  await openConversationList(chat);
  const range = chat.getByRole('combobox', { name: '对话范围', exact: true });
  const selected = await range.selectOption(scope);
  await expect(range).toHaveValue(selected[0]!);
  await conversationSwitcher(chat).click();
}

export async function chatMenuAction(chat: Locator, name: string) {
  const trigger = chat.getByRole('button', { name: '更多对话操作', exact: true });
  if (await trigger.getAttribute('aria-expanded') !== 'true') await trigger.click();
  return chat.getByRole('menu', { name: '更多对话操作', exact: true }).getByRole('menuitem', { name, exact: true });
}
