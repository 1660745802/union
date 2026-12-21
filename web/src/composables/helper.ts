// 站里的小助手发的公开短帖：站标头像、右上「小助手」、可盖章、不可评论、无「谁能看到」菜单（SCREENS §13）。
// 优先看服务端 author.is_bot（role='bot'）；旧服务端没下发该字段时，退回按固定昵称判断。
export const HELPER_NAME = '站里的小助手';
export const isHelperName = (name: string | null | undefined): boolean => name === HELPER_NAME;
export const isHelperAuthor = (author: { nickname?: string | null; is_bot?: boolean } | null | undefined): boolean => {
  if (!author) return false;
  if (typeof author.is_bot === 'boolean') return author.is_bot;
  return isHelperName(author.nickname);
};
