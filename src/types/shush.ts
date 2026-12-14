export type DeliveryStatus = 'queued' | 'sent' | 'delivered' | 'read';

export type MessageType =
  | 'text'
  | 'voice'
  | 'image'
  | 'file'
  | 'sticker'
  | 'gif'
  | 'sketch'
  | 'poll'
  | 'location'
  | 'contact-card'
  | 'video-note'
  | 'call-event';

export type DisappearingTimerSec = 0 | 300 | 3600 | 86400 | 604800;

export type ChatWallpaperId =
  | 'none'
  | 'dusk-grid'
  | 'aurora-mesh'
  | 'midnight-topo'
  | 'warm-ember'
  | 'botanical-dots'
  | 'custom';

export type ChatFontSize = 'sm' | 'md' | 'lg';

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

export type LockMode = 'pin' | 'passphrase';

export type NotificationPrivacyMode = 'full' | 'name-only' | 'hidden';

export type NotificationToneId = 'chime' | 'pulse' | 'bamboo' | 'bell' | 'silent';

export type VibratePatternId = 'default' | 'short' | 'double' | 'off';

export type AppIconDisguiseId = 'shush' | 'calculator' | 'notes' | 'minimal';

export type AutoBackupSchedule = 'off' | 'daily' | 'weekly';

export interface MediaAutoDownloadRuleSet {
  photos: boolean;
  audio: boolean;
  videos: boolean;
  files: boolean;
}

export interface QuietHoursConfig {
  enabled: boolean;
  startHour: number; // 0..23
  endHour: number; // 0..23
}

export interface ChatFolder {
  id: string;
  name: string;
  icon?: string;
  createdAt: number;
}

export interface ContactRequest {
  id: string;
  rendezvousId: string;
  displayName: string;
  handle: string;
  avatarUrl?: string;
  initials: string;
  accentTone: string;
  publicKeyJwk?: JsonWebKey;
  receivedAt: number;
  previewText?: string;
  bio?: string;
  statusEmoji?: string;
}

export interface DataUsageStats {
  messagesBytes: number;
  mediaBytes: number;
  p2pBytes: number;
  callsBytes: number;
  resetAt: number;
}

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
  bio?: string;
  statusEmoji?: string;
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
  bio?: string;
  statusEmoji?: string;
  initials: string;
  accentTone: string;
  fingerprint: string;
  publicKeyJwk?: JsonWebKey;
  favorite: boolean;
  pinned?: boolean;
  pinnedAt?: number;
  archived?: boolean;
  locked?: boolean;
  mutedUntil?: number; // -1 = forever, > Date.now() = muted until timestamp
  momentsMuted?: boolean;
  folderIds?: string[];
  notificationTone?: NotificationToneId;
  vibratePattern?: VibratePatternId;
  isOnline: boolean;
  isTyping?: boolean;
  directP2PActive?: boolean;
  lastSeenAt?: number;
  unreadCount: number;
  markedUnread?: boolean;
  chatTheme?: ChatThemeId; // Per-chat theme override
  pinnedMessageIds?: string[]; // Pinned messages in this 1-on-1 chat
  isSelfNotes?: boolean; // True for Saved Messages (private notes to self)
  disappearingTimerSec?: DisappearingTimerSec; // Per-chat auto-expire timer
  chatWallpaper?: ChatWallpaperId;
  customWallpaperUrl?: string;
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
  blobId?: string;
  keyB64?: string;
  chunkCount?: number;
  downloadState?: 'ready' | 'downloading' | 'failed';
  transcript?: string;
}

export interface PollOption {
  id: string;
  text: string;
  voterIds: string[]; // 'me' or 'peer'
}

export interface PollData {
  question: string;
  options: PollOption[];
  allowMultiple: boolean;
  closed?: boolean;
}

export interface LocationData {
  latitude: number;
  longitude: number;
  label?: string;
  accuracyM?: number;
}

export interface ContactCardData {
  displayName: string;
  handle: string;
  rendezvousId: string;
  fingerprint?: string;
  avatarUrl?: string;
  initials: string;
  accentTone: string;
}

export interface CallEventData {
  mode: 'voice' | 'video';
  direction: 'incoming' | 'outgoing' | 'missed';
  durationSec: number;
  endReason?: CallEndReason;
}

export interface VideoNoteData {
  durationSec: number;
  videoDataUrl?: string;
  localMediaId?: string;
  mimeType?: string;
  posterDataUrl?: string;
}

export interface ScheduledMessageItem {
  id: string;
  contactId: string;
  text: string;
  scheduledFor: number;
  silent?: boolean;
  replyTo?: ReplyRef;
  createdAt: number;
}

export type P2PTransferState =
  | 'waiting-peer'
  | 'connecting'
  | 'transferring'
  | 'paused'
  | 'completed'
  | 'failed'
  | 'canceled';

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
  // Zero-server binary WebRTC P2P file transfer fields
  transferId?: string;
  transferMode?: 'p2p' | 'blob';
  transferState?: P2PTransferState;
  transferProgress?: number;
  transferSpeedBps?: number;
  transferEtaSec?: number;
  totalChunks?: number;
  receivedChunks?: number;
  sha256?: string;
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
  // Extended in-chat capabilities
  editedAt?: number;
  starred?: boolean;
  deliveredAt?: number;
  readAt?: number;
  expiresAt?: number;
  silent?: boolean;
  viewOnce?: boolean;
  viewOnceOpened?: boolean;
  albumGroupId?: string;
  poll?: PollData;
  location?: LocationData;
  contactCard?: ContactCardData;
  callEvent?: CallEventData;
  videoNote?: VideoNoteData;
}

export interface CallRecord {
  id: string;
  contactId: string;
  direction: 'incoming' | 'outgoing' | 'missed';
  mode: 'voice' | 'video';
  durationSec: number;
  timestamp: number;
  route?: 'webrtc' | 'relay';
  endReason?: CallEndReason;
}

export type CallLifecycleState =
  | 'calling'
  | 'ringing'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'ended';

export type CallNetworkQuality = 'excellent' | 'good' | 'fair' | 'poor';

export type CallQualityPreset = 'auto' | 'hd' | 'saver';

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
  qualityPreset?: CallQualityPreset;
  transportMode?: 'webrtc' | 'relay';
  reconnectAttempt?: number;
  videoUpgradePending?: 'incoming' | 'outgoing' | null;
  endReason?: CallEndReason;
  isPiP: boolean;
}

export type MomentLifetime = '24h' | 'until-seen';

export type MomentMediaKind = 'image' | 'video' | 'text';

export type MomentAudience = 'all' | 'except' | 'only';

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
  mediaKind?: MomentMediaKind;
  imageDataUrl: string;
  videoDataUrl?: string;
  textBg?: string;
  textFont?: string;
  textContent?: string;
  caption?: string;
  audience?: MomentAudience;
  audienceContactIds?: string[];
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
  themeFollowSystem?: boolean;
  appIconDisguise?: AppIconDisguiseId;
  appLockEnabled: boolean;
  lockMode?: LockMode;
  maxFailedUnlockAttempts?: 0 | 5 | 10 | 15;
  hasDecoyPin?: boolean;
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
  requireContactApproval?: boolean;
  showActiveNowRail?: boolean;
  saveMomentsToMemories?: boolean;
  defaultDisappearingTimerSec?: DisappearingTimerSec;
  notificationPrivacy?: NotificationPrivacyMode;
  quietHours?: QuietHoursConfig;
  notificationTone?: NotificationToneId;
  ringtone?: NotificationToneId;
  inAppSoundsEnabled?: boolean;
  autoDownloadRules?: {
    wifi: MediaAutoDownloadRuleSet;
    cellular: MediaAutoDownloadRuleSet;
  };
  mediaRetentionDays?: 0 | 7 | 30;
  autoBackupSchedule?: AutoBackupSchedule;
  autoBackupWifiOnly?: boolean;
  batterySaverMode: AutoSaverMode;
  bandwidthSaverMode: AutoSaverMode;
  mediaDownloadPreference: MediaDownloadPreference;
  autoDownloadHd: boolean;
  dataSaverCalls: boolean;
  hapticsEnabled: boolean;
  pingSoundEnabled: boolean;
  preferredLanguage?: string;
  lastDriveBackupAt?: number;
  chatFontSize?: ChatFontSize;
  defaultChatWallpaper?: ChatWallpaperId;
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
  contactRequests?: ContactRequest[];
  folders?: ChatFolder[];
  messages: Record<string, ChatMessage[]>;
  calls: CallRecord[];
  moments: InstantMoment[];
  momentMemories?: InstantMoment[];
  customStickers?: CustomSticker[];
  installedStickerPacks?: StickerPack[];
  recentEmojis?: string[];
  scheduledMessages?: ScheduledMessageItem[];
  dataUsage?: DataUsageStats;
  settings: AppSettings;
}

export interface WrappedVaultStorage {
  version: number;
  lockEnabled?: boolean;
  lockMode?: LockMode;
  autoUnlockSecretB64?: string;
  saltB64: string;
  wrappedDekIvB64: string;
  wrappedDekCipherB64: string;
  payloadIvB64: string;
  payloadCipherB64: string;
  // Optional Decoy / Duress Vault envelope (isolated clean vault unlocked by duress PIN)
  decoySaltB64?: string;
  decoyWrappedDekIvB64?: string;
  decoyWrappedDekCipherB64?: string;
  decoyPayloadIvB64?: string;
  decoyPayloadCipherB64?: string;
  // Lockout / Auto-wipe persistence
  maxFailedAttempts?: number;
  failedAttempts?: number;
  lockoutUntil?: number;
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
