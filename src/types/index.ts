export interface User {
  id: number;
  discord_username: string;
  discord_email: string;
  alamat: string;
  modal_trading: number;
  level: "expert" | "beginner";
  discord_id: string | null;
  current_batch: number | null;
  created_at: Date;
  updated_at: Date;
}

export interface Batch {
  id: number;
  name: string;
  start_date: string | null;
  end_date: string | null;
  status: "waiting" | "starting" | "active" | "full" | "completed";
  max_participants: number;
  current_participants: number;
  created_at: Date;
  updated_at: Date;
  forum_channel_id: string | null;
  general_channel_id: string | null;
}

export interface ValidationResult {
  valid: boolean;
  reason?: string;
}
