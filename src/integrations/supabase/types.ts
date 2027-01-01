export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.5"
  }
  public: {
    Tables: {
      player_profiles: {
        Row: {
          armor: number
          bounty: number
          client_id: string
          created_at: string
          deaths: number
          equipped_accessory: string | null
          equipped_armor: string | null
          equipped_weapon: string | null
          hp: number
          inventory: NonNullable<Json>
          job: string
          kills: number
          level: number
          max_armor: number
          max_hp: number
          money: number
          name: string
          owner_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          armor?: number
          bounty?: number
          client_id: string
          created_at?: string
          deaths?: number
          equipped_accessory?: string | null
          equipped_armor?: string | null
          equipped_weapon?: string | null
          hp?: number
          inventory?: NonNullable<Json>
          job?: string
          kills?: number
          level?: number
          max_armor?: number
          max_hp?: number
          money?: number
          name?: string
          owner_id?: string
          updated_at?: string
        }
        Update: {
          armor?: number
          bounty?: number
          client_id?: string
          created_at?: string
          deaths?: number
          equipped_accessory?: string | null
          equipped_armor?: string | null
          equipped_weapon?: string | null
          hp?: number
          inventory?: NonNullable<Json>
          job?: string
          kills?: number
          level?: number
          max_armor?: number
          max_hp?: number
          money?: number
          name?: string
          owner_id?: string
          updated_at?: string
        }
        Relationships: []
      }
      player_sessions: {
        Row: {
          client_id: string
          created_at: string
          hp: number
          last_seen: string
          max_hp: number
          name: string
          owner_id: string
          x: number
          y: number
        }
        ComputedFields: never
        Insert: {
          client_id: string
          created_at?: string
          hp?: number
          last_seen?: string
          max_hp?: number
          name?: string
          owner_id?: string
          x?: number
          y?: number
        }
        Update: {
          client_id?: string
          created_at?: string
          hp?: number
          last_seen?: string
          max_hp?: number
          name?: string
          owner_id?: string
          x?: number
          y?: number
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      apply_damage: {
        Args: {
          p_shooter_client_id: string
          p_shooter_owner: string
          p_target_client_id: string
          p_weapon_id?: string
        }
        Returns: {
          damage: number
          killed: boolean
          target_hp: number
          target_max_hp: number
        }[]
      }
      apply_hp_delta: {
        Args: { p_client_id: string; p_delta: number }
        Returns: {
          hp: number
          max_hp: number
        }[]
      }
      equip_item: {
        Args: { p_client_id: string; p_item_id: string; p_slot: string }
        Returns: {
          armor: number
          bounty: number
          client_id: string
          created_at: string
          deaths: number
          equipped_accessory: string | null
          equipped_armor: string | null
          equipped_weapon: string | null
          hp: number
          inventory: NonNullable<Json>
          job: string
          kills: number
          level: number
          max_armor: number
          max_hp: number
          money: number
          name: string
          owner_id: string
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "player_profiles"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      gc_player_sessions: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      get_spawn_target: {
        Args: { p_client_id: string }
        Returns: {
          client_id: string
          name: string
          x: number
          y: number
        }[]
      }
      item_catalog: { Args: Record<PropertyKey, never>; Returns: Json }
      load_or_create_profile: {
        Args: { p_client_id: string; p_name: string }
        Returns: {
          armor: number
          bounty: number
          client_id: string
          created_at: string
          deaths: number
          equipped_accessory: string | null
          equipped_armor: string | null
          equipped_weapon: string | null
          hp: number
          inventory: NonNullable<Json>
          job: string
          kills: number
          level: number
          max_armor: number
          max_hp: number
          money: number
          name: string
          owner_id: string
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "player_profiles"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      pickup_item: {
        Args: { p_client_id: string; p_item_id: string; p_qty?: number }
        Returns: {
          armor: number
          bounty: number
          client_id: string
          created_at: string
          deaths: number
          equipped_accessory: string | null
          equipped_armor: string | null
          equipped_weapon: string | null
          hp: number
          inventory: NonNullable<Json>
          job: string
          kills: number
          level: number
          max_armor: number
          max_hp: number
          money: number
          name: string
          owner_id: string
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "player_profiles"
          isOneToOne: true
          isSetofReturn: false
        }
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
