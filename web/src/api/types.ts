export type Visibility = 'public' | 'couple' | 'private';

export const VISIBILITIES: Visibility[] = ['public', 'couple', 'private'];

export interface UserBrief {
  uid: string;
  username: string;
  nickname: string;
  /** 服务端下发的机器账号标记（role='bot'）；旧服务端可能还没有这个字段 */
  is_bot?: boolean;
  avatar_attachment_uid: string | null;
}

export interface Me extends UserBrief {
  bio: string;
  created_at: number;
  role: 'admin' | 'member' | 'bot';
  status: 'active' | 'disabled';
  default_visibility: Visibility;
  solo_mode?: boolean;
}

export interface Attachment {
  uid: string;
  filename: string;
  mime_type: string;
  size_bytes: number;
  width: number | null;
  height: number | null;
  captured_at?: number | null;
  created_at: number;
  url?: string;
}

export interface Reaction {
  stamp: string;
  /** 服务端标准结构：{ stamp, user: UserBrief, mine: boolean } */
  user?: UserBrief;
  mine?: boolean;
  /** 兼容历史扁平结构 */
  user_id?: number;
  user_uid?: string;
  username?: string;
  nickname?: string;
  avatar_attachment_uid?: string | null;
}

export interface EntryQuestion {
  text: string;
  answers: Array<{ author: UserBrief; answer: string }>;
}

export interface Entry {
  uid: string;
  kind: string;
  author: UserBrief;
  visibility: Visibility;
  state: 'normal' | 'archived';
  pinned: boolean;
  occurred_at: number;
  created_at: number;
  updated_at: number;
  locked: boolean;
  locked_until: number | null;
  is_plan?: boolean;
  parent_uid: string | null;
  viewer_can_edit: boolean;
  title: string | null;
  content: string | null;
  question?: EntryQuestion | null;
  mood: string | null;
  location: { name: string | null; lat: number | null; lng: number | null } | null;
  refs: unknown;
  tags: string[];
  attachments: Attachment[];
  reactions: Reaction[];
  comment_count: number;
}

export interface ListPage<T> {
  items: T[];
  next_cursor: string | null;
}

export interface SetupStatus {
  needs_setup: boolean;
  registration_mode: 'invite' | 'open' | 'closed';
  public_feed_enabled: boolean;
  site_name: string;
  invites_required: boolean;
}

export interface AuthResult {
  user: Me;
  tokens: { access_token: string; refresh_token: string; expires_in: number };
}

export interface CoupleState {
  status: 'active' | 'pending' | 'none';
  couple: {
    uid: string;
    partner: UserBrief;
    requested_by_me: boolean;
    start_date: string | null;
    unbind_requested_by_me: boolean;
    unbind_requested_at: number | null;
    created_at: number;
    accepted_at: number | null;
  } | null;
  history_count: number;
}

export interface ProfileResult {
  user: UserBrief & { bio: string; created_at: number };
  relation: 'self' | 'couple' | 'none' | 'blocked';
  rank: number;
  couple_start_date: string | null;
  stats: { entries: number };
  entries: Entry[];
  next_cursor: string | null;
  hidden?: boolean;
}
