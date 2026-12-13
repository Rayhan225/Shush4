export type DeliveryStatus = 'queued' | 'sent' | 'delivered' | 'read';

export type MessageType = 'text' | 'voice' | 'image' | 'file' | 'sticker' | 'gif' | 'sketch';

export type TabId = 'chats' | 'calls' | 'moments' | 'settings';

export type ChatFilter = 'all' | 'unread' | 'favorites' | 'online';

export type LeaveLockDelay = 0 | 30 | 60 | 300; // seconds after leaving app

export type ThemeId =
  | 'shush-dusk'
  | 'pure-black'
  | 'pure-crimson'
  | 'pure-cobalt'
  | 'pure-emerald'
  | 'pure-violet'
  | 'pure-amber'
  | 'shush-daylight'
  | 'ocean-teal'
  | 'twilight-indigo';

export type ChatThemeId = 'default' | ThemeId;

export type BiometricPreference = 'auto' | 'fingerprint' | 'face' | 'pin-only';

export type AutoSaverMode = 'auto' | 'on' | 'off';

export type MediaDownloadPreference = 'ask' | 'app-only' | 'device';

export type PingKind = 'ping' | 'tap' | 'thinking';

export interface CustomSticker {
  id: string;
  dataUrl: string;
  label?: string;
  createdAt: number;
}

export interface StickerPack {
  id: string;
  name: string;
  author: string;
  stickers: { id: string; label: string; dataUrl: string }[];
  installedAt?: number;
}

export interface SketchStroke {
  id: string;
  color: string;
  size: number;
  isEraser?: boolean;
  points: [number, number][]; // Normalized 0..1 coordinates so any phone screen matches perfectly
}

export interface WatchTogetherEvent {
  sessionId: string;
  mediaFingerprint: string;
  mediaName: string;
  action: 'play' | 'pause' | 'seek' | 'rate' | 'close';
  positionSec: number;
  playbackRate: number;
  sentAt: number;
}

export interface UserIdentity {
  displayName: string;
  specialCode: string;
  handle: string; // username#code (globally unique via server claim)
  rendezvousId: string;
  mnemonic: string;
  fingerprint: string;
  syncKeyHash: string;
  avatarDataUrl?: string;
  publicKeyJwk: JsonWebKey;
  privateKeyJwk: JsonWebKey;
  createdAt: number;
  hasBackedUp: boolean;
}

export interface Contact {
  id: string;
  displayName: string;
  nickname?: string; // Private local nickname override for this contact
  handle: string;
  rendezvousId: string;
  avatarUrl?: string;
  initials: string;
  accentTone: string;
  fingerprint: string;
  publicKeyJwk?: JsonWebKey;
  favorite: boolean;
  isOnline: boolean;
  isTyping?: boolean;
  directP2PActive?: boolean;
  lastSeenAt?: number;
  unreadCount: number;
  chatTheme?: ChatThemeId; // Per-chat theme override
  pinnedMessageIds?: string[]; // Pinned messages in this 1-on-1 chat
}

export interface ReplyRef {
  messageId: string;
  senderName: string;
  preview: string;
  momentId?: string;
}

export interface VoiceNoteData {
  durationSec: number;
  waveform: number[];
  mediaLocalId?: string;
  audioDataUrl?: string;
}

export interface AttachmentData {
  fileName: string;
  mimeType: string;
  microPreviewDataUrl?: string;
  lightBytes: number;
  lightDataUrl?: string;
  hdAvailable?: boolean;
  hdDownloaded?: boolean;
  hdBytes?: number;
  hdBlobId?: string;
  hdKeyB64?: string;
  hdChunkCount?: number;
  hdProgress?: number;
  localMediaId?: string;
  savedToDevice?: boolean;
  fileSizeBytes: number;
  gifUrl?: string;
  stickerDataUrl?: string;
  sharedPack?: StickerPack;
}

export interface ChatMessage {
  id: string;
  chatId: string;
  sender: 'me' | 'peer';
  type: MessageType;
  text: string;
  timestamp: number;
  status: DeliveryStatus;
  custodyHeld?: boolean;
  replyTo?: ReplyRef;
  reactions: Record<string, string[]>;
  voiceNote?: VoiceNoteData;
  attachment?: AttachmentData;
}

export interface CallRecord {
  id: string;
  contactId: string;
  direction: 'incoming' | 'outgoing' | 'missed';
  mode: 'voice' | 'video';
  durationSec: number;
  timestamp: number;
}

export type CallLifecycleState =
  | 'calling'
  | 'ringing'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'ended';

export type CallNetworkQuality = 'excellent' | 'good' | 'fair' | 'poor';

export type CallEndReason =
  | 'ended'
  | 'declined'
  | 'busy'
  | 'no-answer'
  | 'unavailable'
  | 'failed';

export interface ActiveCallSession {
  callId: string;
  contactId: string;
  peerRendezvousId: string;
  mode: 'voice' | 'video';
  direction: 'incoming' | 'outgoing';
  state: CallLifecycleState;
  startedAt: number;
  connectedAt?: number;
  isMuted: boolean;
  isSpeakerOn: boolean;
  isVideoEnabled: boolean;
  isRemoteMuted?: boolean;
  isRemoteVideoEnabled?: boolean;
  facingMode?: 'user' | 'environment';
  voiceFirstFallback?: boolean;
  audioOnlyFallback?: boolean;
  networkQuality?: CallNetworkQuality;
  reconnectAttempt?: number;
  videoUpgradePending?: 'incoming' | 'outgoing' | null;
  endReason?: CallEndReason;
  isPiP: boolean;
}

export type MomentLifetime = '24h' | 'until-seen';

export interface MomentViewerEntry {
  contactId: string;
  seenAt: number;
}

export interface MomentReactionEntry {
  contactId: string;
  emoji: string;
  reactedAt: number;
}

export interface InstantMoment {
  id: string;
  ownerId: 'me' | string;
  ownerName: string;
  ownerAvatarUrl?: string;
  imageDataUrl: string;
  caption?: string;
  createdAt: number;
  expiresAt: number;
  lifetime: MomentLifetime;
  seenByIds: string[];
  seenByEntries?: MomentViewerEntry[];
  reactions?: MomentReactionEntry[];
  myReaction?: string;
  seenByMe: boolean;
}

export interface AppSettings {
  theme: ThemeId;
  lockOnLeave: boolean;
  leaveLockDelaySeconds: LeaveLockDelay;
  fingerprintEnabled: boolean;
  biometricPreference: BiometricPreference;
  webAuthnCredentialId?: string;
  privacyScreenOnSwitch: boolean;
  showActiveStatus: boolean;
  showLastSeen: boolean;
  readReceipts: boolean;
  typingIndicators: boolean;
  momentSeenReceipts: boolean;
  batterySaverMode: AutoSaverMode;
  bandwidthSaverMode: AutoSaverMode;
  mediaDownloadPreference: MediaDownloadPreference;
  autoDownloadHd: boolean;
  dataSaverCalls: boolean;
  hapticsEnabled: boolean;
  pingSoundEnabled: boolean;
  preferredLanguage?: string;
  lastDriveBackupAt?: number;
}

export interface BlockedContact {
  rendezvousId: string;
  displayName: string;
  handle: string;
  avatarUrl?: string;
  initials: string;
  accentTone: string;
  blockedAt: number;
}

export interface VaultData {
  identity: UserIdentity;
  contacts: Contact[];
  blockedContacts?: BlockedContact[];
  messages: Record<string, ChatMessage[]>;
  calls: CallRecord[];
  moments: InstantMoment[];
  customStickers?: CustomSticker[];
  installedStickerPacks?: StickerPack[];
  recentEmojis?: string[];
  settings: AppSettings;
}

export interface WrappedVaultStorage {
  version: number;
  saltB64: string;
  wrappedDekIvB64: string;
  wrappedDekCipherB64: string;
  payloadIvB64: string;
  payloadCipherB64: string;
  fingerprintEnabled?: boolean;
  biometricPreference?: BiometricPreference;
  webAuthnCredentialId?: string;
  updatedAt: number;
}

export interface BackupManifest {
  app: 'Shush';
  formatVersion: number;
  exportedAt: number;
  handle: string;
  contactCount: number;
  messageCount: number;
  payloadSha256: string;
}

export interface EncryptedBackupFile {
  magic: 'SHUSH_ENCRYPTED_VAULT_V1';
  saltB64: string;
  ivB64: string;
  ciphertextB64: string;
}
