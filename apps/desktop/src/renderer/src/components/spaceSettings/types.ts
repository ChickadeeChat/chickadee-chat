/** An online space member offered as a transfer-of-ownership target. */
export interface TransferCandidate {
  userId: string;
  name: string;
}

export type SpaceTabId = 'general' | 'moderation' | 'connection';
