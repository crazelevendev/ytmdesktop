// https://listenbrainz.readthedocs.io/en/latest/users/json.html

export type ListenBrainzAdditionalInfo = {
  media_player: string;
  media_player_version?: string;
  submission_client: string;
  submission_client_version?: string;
  origin_url?: string;
  duration_ms?: number;
  music_service?: string;
};

export type ListenBrainzTrackMetadata = {
  artist_name: string;
  track_name: string;
  release_name?: string;
  additional_info?: ListenBrainzAdditionalInfo;
};

export type ListenBrainzListen = {
  listened_at?: number;
  track_metadata: ListenBrainzTrackMetadata;
};

export type ListenBrainzListenType = "playing_now" | "single" | "import";

export type ListenBrainzSubmitBody = {
  listen_type: ListenBrainzListenType;
  payload: ListenBrainzListen[];
};

export type ListenBrainzValidateTokenResponse = {
  code: number;
  message: string;
  valid: boolean;
  user_name?: string;
};

/**
 * Result of a token validation sent to the settings window
 */
export type ListenBrainzTokenValidationResult = {
  // False when the server could not be reached: the token is then neither valid nor invalid
  checked: boolean;
  valid: boolean;
  userName: string | null;
  error: string | null;
};
