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
      activity_log: {
        Row: {
          action_type: string
          actor_id: string | null
          created_at: string
          description: string
          entity_id: string | null
          entity_type: string
          id: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          action_type: string
          actor_id?: string | null
          created_at?: string
          description: string
          entity_id?: string | null
          entity_type: string
          id?: string
          tenant_id: string
        }
        Update: {
          action_type?: string
          actor_id?: string | null
          created_at?: string
          description?: string
          entity_id?: string | null
          entity_type?: string
          id?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "activity_log_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_conversations: {
        Row: {
          created_at: string
          id: string
          messages: NonNullable<Json>
          tenant_id: string
          title: string | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          messages?: NonNullable<Json>
          tenant_id: string
          title?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          messages?: NonNullable<Json>
          tenant_id?: string
          title?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "ai_conversations_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_usage_log: {
        Row: {
          completion_tokens: number
          conversation_id: string | null
          created_at: string
          estimated_cost_cents: number
          id: string
          model: string
          prompt_tokens: number
          tenant_id: string
          total_tokens: number
          user_id: string
        }
        ComputedFields: never
        Insert: {
          completion_tokens?: number
          conversation_id?: string | null
          created_at?: string
          estimated_cost_cents?: number
          id?: string
          model: string
          prompt_tokens?: number
          tenant_id: string
          total_tokens?: number
          user_id: string
        }
        Update: {
          completion_tokens?: number
          conversation_id?: string | null
          created_at?: string
          estimated_cost_cents?: number
          id?: string
          model?: string
          prompt_tokens?: number
          tenant_id?: string
          total_tokens?: number
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "ai_usage_log_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "ai_conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ai_usage_log_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      allowed_signins: {
        Row: {
          created_at: string
          email: string
          invited_by: string | null
          tenant_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          email: string
          invited_by?: string | null
          tenant_id?: string | null
        }
        Update: {
          created_at?: string
          email?: string
          invited_by?: string | null
          tenant_id?: string | null
        }
        Relationships: []
      }
      attendance_corrections: {
        Row: {
          employee_id: string
          id: string
          job_id: string
          status: string
          tenant_id: string
          updated_at: string
          updated_by: string
        }
        ComputedFields: never
        Insert: {
          employee_id: string
          id?: string
          job_id: string
          status: string
          tenant_id: string
          updated_at?: string
          updated_by: string
        }
        Update: {
          employee_id?: string
          id?: string
          job_id?: string
          status?: string
          tenant_id?: string
          updated_at?: string
          updated_by?: string
        }
        Relationships: [
          {
            foreignKeyName: "attendance_corrections_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_corrections_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_corrections_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      caddy_template_items: {
        Row: {
          created_at: string
          default_qty: number
          id: string
          inventory_item_id: string | null
          is_active: boolean
          name: string
          sort_order: number
          tenant_id: string
          unit: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          default_qty?: number
          id?: string
          inventory_item_id?: string | null
          is_active?: boolean
          name: string
          sort_order?: number
          tenant_id: string
          unit?: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          default_qty?: number
          id?: string
          inventory_item_id?: string | null
          is_active?: boolean
          name?: string
          sort_order?: number
          tenant_id?: string
          unit?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "caddy_template_items_inventory_item_id_fkey"
            columns: ["inventory_item_id"]
            isOneToOne: false
            referencedRelation: "inventory_items"
            referencedColumns: ["id"]
          },
        ]
      }
      cleaner_action_reminder_settings: {
        Row: {
          arrival_minutes_after: number
          channels: string[]
          clock_in_minutes_before: number
          enabled: boolean
          tenant_id: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          arrival_minutes_after?: number
          channels?: string[]
          clock_in_minutes_before?: number
          enabled?: boolean
          tenant_id: string
          updated_at?: string
          user_id: string
        }
        Update: {
          arrival_minutes_after?: number
          channels?: string[]
          clock_in_minutes_before?: number
          enabled?: boolean
          tenant_id?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "cleaner_action_reminder_settings_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cleaner_action_reminder_settings_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      client_message_drafts: {
        Row: {
          body: string
          channel: string
          client_id: string
          created_at: string
          created_by: string | null
          id: string
          job_id: string | null
          photo_ids: string[]
          sent_at: string | null
          sent_by: string | null
          status: string
          subject: string
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          body?: string
          channel?: string
          client_id: string
          created_at?: string
          created_by?: string | null
          id?: string
          job_id?: string | null
          photo_ids?: string[]
          sent_at?: string | null
          sent_by?: string | null
          status?: string
          subject?: string
          tenant_id: string
          updated_at?: string
        }
        Update: {
          body?: string
          channel?: string
          client_id?: string
          created_at?: string
          created_by?: string | null
          id?: string
          job_id?: string | null
          photo_ids?: string[]
          sent_at?: string | null
          sent_by?: string | null
          status?: string
          subject?: string
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "client_message_drafts_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "client_message_drafts_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
        ]
      }
      client_messages: {
        Row: {
          body: string
          client_id: string
          created_at: string
          id: string
          read_at: string | null
          retracted_at: string | null
          retracted_by: string | null
          sender_type: string
          sender_user_id: string | null
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          body: string
          client_id: string
          created_at?: string
          id?: string
          read_at?: string | null
          retracted_at?: string | null
          retracted_by?: string | null
          sender_type: string
          sender_user_id?: string | null
          tenant_id: string
        }
        Update: {
          body?: string
          client_id?: string
          created_at?: string
          id?: string
          read_at?: string | null
          retracted_at?: string | null
          retracted_by?: string | null
          sender_type?: string
          sender_user_id?: string | null
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "client_messages_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "client_messages_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      client_notes: {
        Row: {
          client_id: string
          created_at: string
          created_by: string | null
          id: string
          job_id: string | null
          note: string
          property_id: string | null
          tenant_id: string
          visibility: string
        }
        ComputedFields: never
        Insert: {
          client_id: string
          created_at?: string
          created_by?: string | null
          id?: string
          job_id?: string | null
          note: string
          property_id?: string | null
          tenant_id?: string
          visibility?: string
        }
        Update: {
          client_id?: string
          created_at?: string
          created_by?: string | null
          id?: string
          job_id?: string | null
          note?: string
          property_id?: string | null
          tenant_id?: string
          visibility?: string
        }
        Relationships: [
          {
            foreignKeyName: "client_notes_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "client_notes_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "client_notes_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "client_properties"
            referencedColumns: ["id"]
          },
        ]
      }
      client_photos: {
        Row: {
          caption: string | null
          client_id: string
          id: string
          storage_path: string
          tenant_id: string
          uploaded_at: string
          uploaded_by: string | null
        }
        ComputedFields: never
        Insert: {
          caption?: string | null
          client_id: string
          id?: string
          storage_path: string
          tenant_id?: string
          uploaded_at?: string
          uploaded_by?: string | null
        }
        Update: {
          caption?: string | null
          client_id?: string
          id?: string
          storage_path?: string
          tenant_id?: string
          uploaded_at?: string
          uploaded_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "client_photos_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
        ]
      }
      client_properties: {
        Row: {
          address: string
          client_id: string
          color: string | null
          created_at: string
          default_service_type_id: string | null
          id: string
          is_active: boolean
          is_primary: boolean
          label: string
          notes: string | null
          price_cents: number | null
          pricing_type: string | null
          property_type: string | null
          requires_turno_photo_upload: boolean
          service_frequency: string | null
          sop: string | null
          sop_id: string | null
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          address: string
          client_id: string
          color?: string | null
          created_at?: string
          default_service_type_id?: string | null
          id?: string
          is_active?: boolean
          is_primary?: boolean
          label: string
          notes?: string | null
          price_cents?: number | null
          pricing_type?: string | null
          property_type?: string | null
          requires_turno_photo_upload?: boolean
          service_frequency?: string | null
          sop?: string | null
          sop_id?: string | null
          tenant_id: string
          updated_at?: string
        }
        Update: {
          address?: string
          client_id?: string
          color?: string | null
          created_at?: string
          default_service_type_id?: string | null
          id?: string
          is_active?: boolean
          is_primary?: boolean
          label?: string
          notes?: string | null
          price_cents?: number | null
          pricing_type?: string | null
          property_type?: string | null
          requires_turno_photo_upload?: boolean
          service_frequency?: string | null
          sop?: string | null
          sop_id?: string | null
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "client_properties_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "client_properties_default_service_type_id_fkey"
            columns: ["default_service_type_id"]
            isOneToOne: false
            referencedRelation: "service_types"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "client_properties_sop_id_fkey"
            columns: ["sop_id"]
            isOneToOne: false
            referencedRelation: "sops"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "client_properties_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      client_schedule_sends: {
        Row: {
          body: string
          channel: string
          client_id: string
          fingerprint: string
          id: string
          period_end: string
          period_start: string
          sent_at: string
          sent_by: string
          sent_to: string | null
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          body: string
          channel?: string
          client_id: string
          fingerprint: string
          id?: string
          period_end: string
          period_start: string
          sent_at?: string
          sent_by: string
          sent_to?: string | null
          tenant_id: string
        }
        Update: {
          body?: string
          channel?: string
          client_id?: string
          fingerprint?: string
          id?: string
          period_end?: string
          period_start?: string
          sent_at?: string
          sent_by?: string
          sent_to?: string | null
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "client_schedule_sends_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "client_schedule_sends_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      client_service_requests: {
        Row: {
          client_id: string
          created_at: string
          id: string
          notes: string | null
          requested_date: string | null
          service_type_id: string | null
          status: string
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          client_id: string
          created_at?: string
          id?: string
          notes?: string | null
          requested_date?: string | null
          service_type_id?: string | null
          status?: string
          tenant_id: string
          updated_at?: string
        }
        Update: {
          client_id?: string
          created_at?: string
          id?: string
          notes?: string | null
          requested_date?: string | null
          service_type_id?: string | null
          status?: string
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "client_service_requests_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "client_service_requests_service_type_id_fkey"
            columns: ["service_type_id"]
            isOneToOne: false
            referencedRelation: "service_types"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "client_service_requests_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      client_template_preferences: {
        Row: {
          client_id: string
          created_at: string
          email_template_overrides: NonNullable<Json>
          id: string
          quote_template_id: string | null
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          client_id: string
          created_at?: string
          email_template_overrides?: NonNullable<Json>
          id?: string
          quote_template_id?: string | null
          tenant_id: string
          updated_at?: string
        }
        Update: {
          client_id?: string
          created_at?: string
          email_template_overrides?: NonNullable<Json>
          id?: string
          quote_template_id?: string | null
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "client_template_preferences_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: true
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "client_template_preferences_quote_template_id_fkey"
            columns: ["quote_template_id"]
            isOneToOne: false
            referencedRelation: "quote_templates"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "client_template_preferences_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      clients: {
        Row: {
          bill_monthly: boolean
          billing_address: string | null
          billing_email: string | null
          billing_phone: string | null
          client_sop: string | null
          color: string | null
          combine_properties: boolean
          company_name: string | null
          created_at: string
          email: string | null
          first_name: string | null
          id: string
          invoice_reminders: boolean
          is_active: boolean
          is_airbnb_host: boolean
          last_name: string | null
          lead_source: string | null
          payment_terms_days: number | null
          pays_by_check: boolean
          phone: string | null
          preferred_delivery: string | null
          preferred_payment_method: string | null
          secondary_email: string | null
          secondary_phone: string | null
          service_address: string | null
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          bill_monthly?: boolean
          billing_address?: string | null
          billing_email?: string | null
          billing_phone?: string | null
          client_sop?: string | null
          color?: string | null
          combine_properties?: boolean
          company_name?: string | null
          created_at?: string
          email?: string | null
          first_name?: string | null
          id?: string
          invoice_reminders?: boolean
          is_active?: boolean
          is_airbnb_host?: boolean
          last_name?: string | null
          lead_source?: string | null
          payment_terms_days?: number | null
          pays_by_check?: boolean
          phone?: string | null
          preferred_delivery?: string | null
          preferred_payment_method?: string | null
          secondary_email?: string | null
          secondary_phone?: string | null
          service_address?: string | null
          tenant_id: string
          updated_at?: string
        }
        Update: {
          bill_monthly?: boolean
          billing_address?: string | null
          billing_email?: string | null
          billing_phone?: string | null
          client_sop?: string | null
          color?: string | null
          combine_properties?: boolean
          company_name?: string | null
          created_at?: string
          email?: string | null
          first_name?: string | null
          id?: string
          invoice_reminders?: boolean
          is_active?: boolean
          is_airbnb_host?: boolean
          last_name?: string | null
          lead_source?: string | null
          payment_terms_days?: number | null
          pays_by_check?: boolean
          phone?: string | null
          preferred_delivery?: string | null
          preferred_payment_method?: string | null
          secondary_email?: string | null
          secondary_phone?: string | null
          service_address?: string | null
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "clients_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      drive_time_corrections: {
        Row: {
          category: string
          corrected_at: string
          corrected_end: string | null
          corrected_start: string | null
          editor_id: string
          employee_id: string
          id: string
          job_id: string | null
          original_end: string
          original_start: string
          reason: string
          source: string
          source_id: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          category: string
          corrected_at?: string
          corrected_end?: string | null
          corrected_start?: string | null
          editor_id: string
          employee_id: string
          id?: string
          job_id?: string | null
          original_end: string
          original_start: string
          reason?: string
          source: string
          source_id: string
          tenant_id: string
        }
        Update: {
          category?: string
          corrected_at?: string
          corrected_end?: string | null
          corrected_start?: string | null
          editor_id?: string
          employee_id?: string
          id?: string
          job_id?: string | null
          original_end?: string
          original_start?: string
          reason?: string
          source?: string
          source_id?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "drive_time_corrections_editor_id_fkey"
            columns: ["editor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "drive_time_corrections_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "drive_time_corrections_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "drive_time_corrections_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      email_templates: {
        Row: {
          body_html: string
          created_at: string
          id: string
          is_active: boolean
          name: string
          subject: string
          tenant_id: string
          trigger_event: Database["public"]["Enums"]["email_trigger_event"]
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          body_html?: string
          created_at?: string
          id?: string
          is_active?: boolean
          name: string
          subject?: string
          tenant_id: string
          trigger_event: Database["public"]["Enums"]["email_trigger_event"]
          updated_at?: string
        }
        Update: {
          body_html?: string
          created_at?: string
          id?: string
          is_active?: boolean
          name?: string
          subject?: string
          tenant_id?: string
          trigger_event?: Database["public"]["Enums"]["email_trigger_event"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "email_templates_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      employee_caddy_items: {
        Row: {
          created_at: string
          employee_id: string
          id: string
          inventory_item_id: string | null
          level_pct: number
          name: string
          notes: string | null
          qty: number
          sort_order: number
          template_item_id: string | null
          tenant_id: string
          unit: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          employee_id: string
          id?: string
          inventory_item_id?: string | null
          level_pct?: number
          name: string
          notes?: string | null
          qty?: number
          sort_order?: number
          template_item_id?: string | null
          tenant_id: string
          unit?: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          employee_id?: string
          id?: string
          inventory_item_id?: string | null
          level_pct?: number
          name?: string
          notes?: string | null
          qty?: number
          sort_order?: number
          template_item_id?: string | null
          tenant_id?: string
          unit?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "employee_caddy_items_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "employee_caddy_items_inventory_item_id_fkey"
            columns: ["inventory_item_id"]
            isOneToOne: false
            referencedRelation: "inventory_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "employee_caddy_items_template_item_id_fkey"
            columns: ["template_item_id"]
            isOneToOne: false
            referencedRelation: "caddy_template_items"
            referencedColumns: ["id"]
          },
        ]
      }
      employee_job_details: {
        Row: {
          created_at: string
          job_title: string | null
          profile_id: string
          start_date: string | null
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          job_title?: string | null
          profile_id: string
          start_date?: string | null
          tenant_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          job_title?: string | null
          profile_id?: string
          start_date?: string | null
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "employee_job_details_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      employee_permissions: {
        Row: {
          can_manage_clients_employees: boolean
          can_schedule: boolean
          can_view_client_cpni: boolean
          can_view_employee_contacts: boolean
          can_view_financials: boolean
          can_view_pricing: boolean
          can_view_wages: boolean
          employee_id: string
          id: string
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          can_manage_clients_employees?: boolean
          can_schedule?: boolean
          can_view_client_cpni?: boolean
          can_view_employee_contacts?: boolean
          can_view_financials?: boolean
          can_view_pricing?: boolean
          can_view_wages?: boolean
          employee_id: string
          id?: string
          tenant_id: string
          updated_at?: string
        }
        Update: {
          can_manage_clients_employees?: boolean
          can_schedule?: boolean
          can_view_client_cpni?: boolean
          can_view_employee_contacts?: boolean
          can_view_financials?: boolean
          can_view_pricing?: boolean
          can_view_wages?: boolean
          employee_id?: string
          id?: string
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "employee_permissions_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      employee_reminder_attempts: {
        Row: {
          accepted_at: string | null
          action: string
          attempted_at: string
          channel: string
          error: string | null
          id: string
          job_id: string
          reminder_key: string
          scheduled_start: string
          stage: string
          status: string
          tenant_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          accepted_at?: string | null
          action: string
          attempted_at?: string
          channel: string
          error?: string | null
          id?: string
          job_id: string
          reminder_key: string
          scheduled_start: string
          stage: string
          status?: string
          tenant_id: string
          user_id: string
        }
        Update: {
          accepted_at?: string | null
          action?: string
          attempted_at?: string
          channel?: string
          error?: string | null
          id?: string
          job_id?: string
          reminder_key?: string
          scheduled_start?: string
          stage?: string
          status?: string
          tenant_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "employee_reminder_attempts_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "employee_reminder_attempts_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "employee_reminder_attempts_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      employee_reminder_device_attempts: {
        Row: {
          accepted_at: string | null
          attempt_id: string
          attempted_at: string
          device_id: string | null
          error: string | null
          id: string
          status: string
          subscription_id: string | null
          tenant_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          accepted_at?: string | null
          attempt_id: string
          attempted_at?: string
          device_id?: string | null
          error?: string | null
          id?: string
          status: string
          subscription_id?: string | null
          tenant_id: string
          user_id: string
        }
        Update: {
          accepted_at?: string | null
          attempt_id?: string
          attempted_at?: string
          device_id?: string | null
          error?: string | null
          id?: string
          status?: string
          subscription_id?: string | null
          tenant_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "employee_reminder_device_attempts_attempt_id_fkey"
            columns: ["attempt_id"]
            isOneToOne: false
            referencedRelation: "employee_reminder_attempts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "employee_reminder_device_attempts_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "employee_reminder_device_attempts_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      employee_reminder_pilots: {
        Row: {
          before_enabled: boolean
          before_minutes: number
          channel: string
          delivery_enabled: boolean
          followup_enabled: boolean
          followup_minutes: number
          participant_ids: string[]
          rollout_all: boolean
          start_enabled: boolean
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          before_enabled?: boolean
          before_minutes?: number
          channel?: string
          delivery_enabled?: boolean
          followup_enabled?: boolean
          followup_minutes?: number
          participant_ids?: string[]
          rollout_all?: boolean
          start_enabled?: boolean
          tenant_id: string
          updated_at?: string
        }
        Update: {
          before_enabled?: boolean
          before_minutes?: number
          channel?: string
          delivery_enabled?: boolean
          followup_enabled?: boolean
          followup_minutes?: number
          participant_ids?: string[]
          rollout_all?: boolean
          start_enabled?: boolean
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "employee_reminder_pilots_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      employee_time_off: {
        Row: {
          all_day: boolean
          category: string
          created_at: string
          created_by: string | null
          employee_id: string
          end_date: string
          end_time: string | null
          ends_at: string
          hours: number
          id: string
          note: string | null
          reason: string
          start_date: string
          start_time: string | null
          starts_at: string
          tenant_id: string
          time_off_request_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          all_day?: boolean
          category?: string
          created_at?: string
          created_by?: string | null
          employee_id: string
          end_date: string
          end_time?: string | null
          ends_at: string
          hours?: number
          id?: string
          note?: string | null
          reason?: string
          start_date: string
          start_time?: string | null
          starts_at: string
          tenant_id: string
          time_off_request_id?: string | null
          updated_at?: string
        }
        Update: {
          all_day?: boolean
          category?: string
          created_at?: string
          created_by?: string | null
          employee_id?: string
          end_date?: string
          end_time?: string | null
          ends_at?: string
          hours?: number
          id?: string
          note?: string | null
          reason?: string
          start_date?: string
          start_time?: string | null
          starts_at?: string
          tenant_id?: string
          time_off_request_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "employee_time_off_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "employee_time_off_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "employee_time_off_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "employee_time_off_time_off_request_id_fkey"
            columns: ["time_off_request_id"]
            isOneToOne: true
            referencedRelation: "time_off_requests"
            referencedColumns: ["id"]
          },
        ]
      }
      employee_unavailability: {
        Row: {
          all_day: boolean
          created_at: string
          employee_id: string
          ends_at: string
          id: string
          reason: string | null
          starts_at: string
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          all_day?: boolean
          created_at?: string
          employee_id: string
          ends_at: string
          id?: string
          reason?: string | null
          starts_at: string
          tenant_id: string
          updated_at?: string
        }
        Update: {
          all_day?: boolean
          created_at?: string
          employee_id?: string
          ends_at?: string
          id?: string
          reason?: string | null
          starts_at?: string
          tenant_id?: string
          updated_at?: string
        }
        Relationships: []
      }
      gps_consent_log: {
        Row: {
          consent_given_at: string
          consent_method: string
          created_at: string
          employee_id: string
          id: string
          ip_address: string | null
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          consent_given_at?: string
          consent_method: string
          created_at?: string
          employee_id: string
          id?: string
          ip_address?: string | null
          tenant_id: string
        }
        Update: {
          consent_given_at?: string
          consent_method?: string
          created_at?: string
          employee_id?: string
          id?: string
          ip_address?: string | null
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "gps_consent_log_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      integration_errors: {
        Row: {
          created_at: string
          error_message: string
          id: string
          inbound_payload: Json | null
          resolved: boolean
          resolved_at: string | null
          resolved_by: string | null
          source: string
          tenant_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          error_message: string
          id?: string
          inbound_payload?: Json | null
          resolved?: boolean
          resolved_at?: string | null
          resolved_by?: string | null
          source: string
          tenant_id?: string | null
        }
        Update: {
          created_at?: string
          error_message?: string
          id?: string
          inbound_payload?: Json | null
          resolved?: boolean
          resolved_at?: string | null
          resolved_by?: string | null
          source?: string
          tenant_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "integration_errors_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      integrations: {
        Row: {
          access_token: string | null
          connected_at: string | null
          created_at: string
          external_account_id: string | null
          id: string
          is_connected: boolean
          provider: Database["public"]["Enums"]["integration_provider"]
          refresh_token: string | null
          settings: NonNullable<Json>
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          access_token?: string | null
          connected_at?: string | null
          created_at?: string
          external_account_id?: string | null
          id?: string
          is_connected?: boolean
          provider: Database["public"]["Enums"]["integration_provider"]
          refresh_token?: string | null
          settings?: NonNullable<Json>
          tenant_id: string
          updated_at?: string
        }
        Update: {
          access_token?: string | null
          connected_at?: string | null
          created_at?: string
          external_account_id?: string | null
          id?: string
          is_connected?: boolean
          provider?: Database["public"]["Enums"]["integration_provider"]
          refresh_token?: string | null
          settings?: NonNullable<Json>
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "integrations_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      inventory_items: {
        Row: {
          cost_per_unit_cents: number
          created_at: string
          id: string
          is_active: boolean
          name: string
          notes: string | null
          quantity_on_hand: number
          reorder_threshold: number
          sku: string | null
          tenant_id: string
          unit: string
          updated_at: string
          vendor_name: string | null
          vendor_sku: string | null
        }
        ComputedFields: never
        Insert: {
          cost_per_unit_cents?: number
          created_at?: string
          id?: string
          is_active?: boolean
          name: string
          notes?: string | null
          quantity_on_hand?: number
          reorder_threshold?: number
          sku?: string | null
          tenant_id: string
          unit?: string
          updated_at?: string
          vendor_name?: string | null
          vendor_sku?: string | null
        }
        Update: {
          cost_per_unit_cents?: number
          created_at?: string
          id?: string
          is_active?: boolean
          name?: string
          notes?: string | null
          quantity_on_hand?: number
          reorder_threshold?: number
          sku?: string | null
          tenant_id?: string
          unit?: string
          updated_at?: string
          vendor_name?: string | null
          vendor_sku?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "inventory_items_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      inventory_transactions: {
        Row: {
          change_amount: number
          created_at: string
          created_by: string | null
          id: string
          item_id: string
          job_id: string | null
          notes: string | null
          reason: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          change_amount: number
          created_at?: string
          created_by?: string | null
          id?: string
          item_id: string
          job_id?: string | null
          notes?: string | null
          reason?: string
          tenant_id: string
        }
        Update: {
          change_amount?: number
          created_at?: string
          created_by?: string | null
          id?: string
          item_id?: string
          job_id?: string | null
          notes?: string | null
          reason?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "inventory_transactions_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "inventory_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_transactions_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_transactions_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      invoice_line_items: {
        Row: {
          created_at: string
          description: string
          details: string | null
          hours: number | null
          hours_manual: boolean
          id: string
          invoice_id: string
          job_id: string | null
          line_total_cents: number
          quantity: number
          service_date: string | null
          sort_order: number
          tenant_id: string
          unit_price_cents: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          description: string
          details?: string | null
          hours?: number | null
          hours_manual?: boolean
          id?: string
          invoice_id: string
          job_id?: string | null
          line_total_cents?: number
          quantity?: number
          service_date?: string | null
          sort_order?: number
          tenant_id: string
          unit_price_cents?: number
        }
        Update: {
          created_at?: string
          description?: string
          details?: string | null
          hours?: number | null
          hours_manual?: boolean
          id?: string
          invoice_id?: string
          job_id?: string | null
          line_total_cents?: number
          quantity?: number
          service_date?: string | null
          sort_order?: number
          tenant_id?: string
          unit_price_cents?: number
        }
        Relationships: [
          {
            foreignKeyName: "invoice_line_items_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
        ]
      }
      invoices: {
        Row: {
          allow_card: boolean
          allow_venmo: boolean
          amount_cents: number
          archived_at: string | null
          archived_by: string | null
          balance_cents: number
          bundle_month: string | null
          card_surcharge: boolean
          cleanings_count: number | null
          client_id: string
          client_message: string | null
          created_at: string
          currency: string
          discount_cents: number
          due_at: string | null
          due_date: string | null
          id: string
          is_historical: boolean
          issue_date: string
          job_id: string | null
          number: string
          paid_at: string | null
          paid_cents: number
          pay_link: string | null
          pay_token: string
          payment_terms_days: number | null
          photo_ids: string[]
          property_id: string | null
          sent_at: string | null
          sent_by: string | null
          sent_method: string | null
          status: Database["public"]["Enums"]["invoice_status"]
          subject: string | null
          subtotal_cents: number
          surcharge_cents: number
          tax_cents: number
          tax_rate_bp: number
          tenant_id: string
          terms_text: string | null
          total_cents: number
        }
        ComputedFields: never
        Insert: {
          allow_card?: boolean
          allow_venmo?: boolean
          amount_cents?: number
          archived_at?: string | null
          archived_by?: string | null
          balance_cents?: number
          bundle_month?: string | null
          card_surcharge?: boolean
          cleanings_count?: number | null
          client_id: string
          client_message?: string | null
          created_at?: string
          currency?: string
          discount_cents?: number
          due_at?: string | null
          due_date?: string | null
          id?: string
          is_historical?: boolean
          issue_date?: string
          job_id?: string | null
          number: string
          paid_at?: string | null
          paid_cents?: number
          pay_link?: string | null
          pay_token?: string
          payment_terms_days?: number | null
          photo_ids?: string[]
          property_id?: string | null
          sent_at?: string | null
          sent_by?: string | null
          sent_method?: string | null
          status?: Database["public"]["Enums"]["invoice_status"]
          subject?: string | null
          subtotal_cents?: number
          surcharge_cents?: number
          tax_cents?: number
          tax_rate_bp?: number
          tenant_id: string
          terms_text?: string | null
          total_cents?: number
        }
        Update: {
          allow_card?: boolean
          allow_venmo?: boolean
          amount_cents?: number
          archived_at?: string | null
          archived_by?: string | null
          balance_cents?: number
          bundle_month?: string | null
          card_surcharge?: boolean
          cleanings_count?: number | null
          client_id?: string
          client_message?: string | null
          created_at?: string
          currency?: string
          discount_cents?: number
          due_at?: string | null
          due_date?: string | null
          id?: string
          is_historical?: boolean
          issue_date?: string
          job_id?: string | null
          number?: string
          paid_at?: string | null
          paid_cents?: number
          pay_link?: string | null
          pay_token?: string
          payment_terms_days?: number | null
          photo_ids?: string[]
          property_id?: string | null
          sent_at?: string | null
          sent_by?: string | null
          sent_method?: string | null
          status?: Database["public"]["Enums"]["invoice_status"]
          subject?: string | null
          subtotal_cents?: number
          surcharge_cents?: number
          tax_cents?: number
          tax_rate_bp?: number
          tenant_id?: string
          terms_text?: string | null
          total_cents?: number
        }
        Relationships: [
          {
            foreignKeyName: "invoices_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoices_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoices_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "client_properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoices_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      job_employees: {
        Row: {
          created_at: string
          employee_id: string
          id: string
          job_id: string
          scheduled_end: string | null
          scheduled_start: string | null
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          employee_id: string
          id?: string
          job_id: string
          scheduled_end?: string | null
          scheduled_start?: string | null
          tenant_id: string
        }
        Update: {
          created_at?: string
          employee_id?: string
          id?: string
          job_id?: string
          scheduled_end?: string | null
          scheduled_start?: string | null
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "job_employees_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_employees_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_employees_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      job_inventory_checks: {
        Row: {
          item_id: string
          job_id: string
          level: string | null
          quantity: number | null
          tenant_id: string
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          item_id: string
          job_id: string
          level?: string | null
          quantity?: number | null
          tenant_id: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          item_id?: string
          job_id?: string
          level?: string | null
          quantity?: number | null
          tenant_id?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "job_inventory_checks_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "property_inventory_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_inventory_checks_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_inventory_checks_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_inventory_checks_updated_by_fkey"
            columns: ["updated_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      job_photos: {
        Row: {
          attribution_review_reason: string | null
          caption: string | null
          captured_property_id: string | null
          cleaner_assignment_id: string | null
          created_at: string
          id: string
          job_id: string
          photo_type: Database["public"]["Enums"]["photo_type"]
          storage_path: string
          taken_at: string | null
          tenant_id: string
          updated_at: string
          uploaded_at: string
          uploaded_by: string | null
        }
        ComputedFields: never
        Insert: {
          attribution_review_reason?: string | null
          caption?: string | null
          captured_property_id?: string | null
          cleaner_assignment_id?: string | null
          created_at?: string
          id?: string
          job_id: string
          photo_type?: Database["public"]["Enums"]["photo_type"]
          storage_path: string
          taken_at?: string | null
          tenant_id: string
          updated_at?: string
          uploaded_at?: string
          uploaded_by?: string | null
        }
        Update: {
          attribution_review_reason?: string | null
          caption?: string | null
          captured_property_id?: string | null
          cleaner_assignment_id?: string | null
          created_at?: string
          id?: string
          job_id?: string
          photo_type?: Database["public"]["Enums"]["photo_type"]
          storage_path?: string
          taken_at?: string | null
          tenant_id?: string
          updated_at?: string
          uploaded_at?: string
          uploaded_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "job_photos_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_photos_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      job_sop_confirmations: {
        Row: {
          confirmed_at: string
          employee_id: string
          job_id: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          confirmed_at?: string
          employee_id: string
          job_id: string
          tenant_id: string
        }
        Update: {
          confirmed_at?: string
          employee_id?: string
          job_id?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "job_sop_confirmations_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_sop_confirmations_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_sop_confirmations_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      job_sop_item_events: {
        Row: {
          actor_id: string | null
          completed: boolean
          created_at: string
          employee_id: string | null
          id: string
          is_correction: boolean
          item_id: string
          job_id: string
          recorded_at: string | null
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          actor_id?: string | null
          completed: boolean
          created_at?: string
          employee_id?: string | null
          id?: string
          is_correction?: boolean
          item_id: string
          job_id: string
          recorded_at?: string | null
          tenant_id: string
        }
        Update: {
          actor_id?: string | null
          completed?: boolean
          created_at?: string
          employee_id?: string | null
          id?: string
          is_correction?: boolean
          item_id?: string
          job_id?: string
          recorded_at?: string | null
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "job_sop_item_events_item_id_fkey"
            columns: ["item_id"]
            isOneToOne: false
            referencedRelation: "job_sop_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_sop_item_events_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_sop_item_events_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      job_sop_items: {
        Row: {
          completed: boolean
          completed_at: string | null
          completed_by: string | null
          employee_id: string | null
          id: string
          job_id: string
          label: string
          label_uk: string | null
          position: number
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          completed?: boolean
          completed_at?: string | null
          completed_by?: string | null
          employee_id?: string | null
          id?: string
          job_id: string
          label: string
          label_uk?: string | null
          position: number
          tenant_id: string
        }
        Update: {
          completed?: boolean
          completed_at?: string | null
          completed_by?: string | null
          employee_id?: string | null
          id?: string
          job_id?: string
          label?: string
          label_uk?: string | null
          position?: number
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "job_sop_items_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_sop_items_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      job_visits: {
        Row: {
          arrived_at: string
          created_at: string
          employee_id: string
          id: string
          job_id: string
          left_at: string | null
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          arrived_at?: string
          created_at?: string
          employee_id: string
          id?: string
          job_id: string
          left_at?: string | null
          tenant_id: string
          updated_at?: string
        }
        Update: {
          arrived_at?: string
          created_at?: string
          employee_id?: string
          id?: string
          job_id?: string
          left_at?: string | null
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "job_visits_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "job_visits_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
        ]
      }
      jobs: {
        Row: {
          actual_end: string | null
          actual_start: string | null
          assigned_to: string | null
          client_id: string
          created_at: string
          external_id: string | null
          external_metadata: Json | null
          external_source: string | null
          id: string
          is_recurring: boolean
          location_needs_review: boolean
          notes: string | null
          open_spots: number
          price_cents: number
          property_id: string | null
          property_type: string | null
          published_at: string | null
          recurrence_end: string | null
          recurrence_group_id: string | null
          recurrence_rule: string | null
          scheduled_end: string
          scheduled_start: string
          service_address: string | null
          service_location_label: string | null
          service_type_id: string
          sop_confirmed_at: string | null
          sop_confirmed_by: string | null
          status: Database["public"]["Enums"]["job_status"]
          tenant_id: string
          turno_photos_confirmed_at: string | null
          turno_photos_confirmed_by: string | null
          turno_photos_confirmed_ids: string[]
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          actual_end?: string | null
          actual_start?: string | null
          assigned_to?: string | null
          client_id: string
          created_at?: string
          external_id?: string | null
          external_metadata?: Json | null
          external_source?: string | null
          id?: string
          is_recurring?: boolean
          location_needs_review?: boolean
          notes?: string | null
          open_spots?: number
          price_cents?: number
          property_id?: string | null
          property_type?: string | null
          published_at?: string | null
          recurrence_end?: string | null
          recurrence_group_id?: string | null
          recurrence_rule?: string | null
          scheduled_end: string
          scheduled_start: string
          service_address?: string | null
          service_location_label?: string | null
          service_type_id: string
          sop_confirmed_at?: string | null
          sop_confirmed_by?: string | null
          status?: Database["public"]["Enums"]["job_status"]
          tenant_id: string
          turno_photos_confirmed_at?: string | null
          turno_photos_confirmed_by?: string | null
          turno_photos_confirmed_ids?: string[]
          updated_at?: string
        }
        Update: {
          actual_end?: string | null
          actual_start?: string | null
          assigned_to?: string | null
          client_id?: string
          created_at?: string
          external_id?: string | null
          external_metadata?: Json | null
          external_source?: string | null
          id?: string
          is_recurring?: boolean
          location_needs_review?: boolean
          notes?: string | null
          open_spots?: number
          price_cents?: number
          property_id?: string | null
          property_type?: string | null
          published_at?: string | null
          recurrence_end?: string | null
          recurrence_group_id?: string | null
          recurrence_rule?: string | null
          scheduled_end?: string
          scheduled_start?: string
          service_address?: string | null
          service_location_label?: string | null
          service_type_id?: string
          sop_confirmed_at?: string | null
          sop_confirmed_by?: string | null
          status?: Database["public"]["Enums"]["job_status"]
          tenant_id?: string
          turno_photos_confirmed_at?: string | null
          turno_photos_confirmed_by?: string | null
          turno_photos_confirmed_ids?: string[]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "jobs_assigned_to_fkey"
            columns: ["assigned_to"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "jobs_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "jobs_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "client_properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "jobs_service_type_id_fkey"
            columns: ["service_type_id"]
            isOneToOne: false
            referencedRelation: "service_types"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "jobs_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      leads: {
        Row: {
          ack_attempts: number
          ack_claimed_at: string | null
          ack_error: string | null
          ack_key_seq: number
          ack_status: string | null
          ack_status_at: string | null
          assigned_to: string | null
          city: string | null
          cleaning_frequency: string | null
          client_id: string | null
          created_at: string
          email: string | null
          id: string
          last_contacted_at: string | null
          name: string | null
          notes: string | null
          payload: NonNullable<Json>
          phone: string | null
          property_size: string | null
          requested_service_date: string | null
          service_interest: string | null
          source: string
          status: Database["public"]["Enums"]["lead_status"]
          submission_id: string | null
          submitted_at: string
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          ack_attempts?: number
          ack_claimed_at?: string | null
          ack_error?: string | null
          ack_key_seq?: number
          ack_status?: string | null
          ack_status_at?: string | null
          assigned_to?: string | null
          city?: string | null
          cleaning_frequency?: string | null
          client_id?: string | null
          created_at?: string
          email?: string | null
          id?: string
          last_contacted_at?: string | null
          name?: string | null
          notes?: string | null
          payload?: NonNullable<Json>
          phone?: string | null
          property_size?: string | null
          requested_service_date?: string | null
          service_interest?: string | null
          source?: string
          status?: Database["public"]["Enums"]["lead_status"]
          submission_id?: string | null
          submitted_at?: string
          tenant_id: string
          updated_at?: string
        }
        Update: {
          ack_attempts?: number
          ack_claimed_at?: string | null
          ack_error?: string | null
          ack_key_seq?: number
          ack_status?: string | null
          ack_status_at?: string | null
          assigned_to?: string | null
          city?: string | null
          cleaning_frequency?: string | null
          client_id?: string | null
          created_at?: string
          email?: string | null
          id?: string
          last_contacted_at?: string | null
          name?: string | null
          notes?: string | null
          payload?: NonNullable<Json>
          phone?: string | null
          property_size?: string | null
          requested_service_date?: string | null
          service_interest?: string | null
          source?: string
          status?: Database["public"]["Enums"]["lead_status"]
          submission_id?: string | null
          submitted_at?: string
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "leads_assigned_to_fkey"
            columns: ["assigned_to"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "leads_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "leads_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      notification_templates: {
        Row: {
          body: string
          channel: Database["public"]["Enums"]["notification_channel"]
          created_at: string
          id: string
          is_active: boolean
          name: string
          subject: string | null
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          body: string
          channel: Database["public"]["Enums"]["notification_channel"]
          created_at?: string
          id?: string
          is_active?: boolean
          name: string
          subject?: string | null
          tenant_id: string
          updated_at?: string
        }
        Update: {
          body?: string
          channel?: Database["public"]["Enums"]["notification_channel"]
          created_at?: string
          id?: string
          is_active?: boolean
          name?: string
          subject?: string | null
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "notification_templates_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      notifications: {
        Row: {
          action_reminder_key: string | null
          channel: Database["public"]["Enums"]["notification_channel"]
          created_at: string
          delivery_claimed_at: string | null
          error: string | null
          id: string
          payload: NonNullable<Json>
          recalled_at: string | null
          recalled_by: string | null
          recipient_id: string
          recipient_type: Database["public"]["Enums"]["notification_recipient_type"]
          scheduled_for: string
          sent_at: string | null
          status: Database["public"]["Enums"]["notification_status"]
          template_name: string
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          action_reminder_key?: string | null
          channel: Database["public"]["Enums"]["notification_channel"]
          created_at?: string
          delivery_claimed_at?: string | null
          error?: string | null
          id?: string
          payload?: NonNullable<Json>
          recalled_at?: string | null
          recalled_by?: string | null
          recipient_id: string
          recipient_type: Database["public"]["Enums"]["notification_recipient_type"]
          scheduled_for?: string
          sent_at?: string | null
          status?: Database["public"]["Enums"]["notification_status"]
          template_name: string
          tenant_id: string
          updated_at?: string
        }
        Update: {
          action_reminder_key?: string | null
          channel?: Database["public"]["Enums"]["notification_channel"]
          created_at?: string
          delivery_claimed_at?: string | null
          error?: string | null
          id?: string
          payload?: NonNullable<Json>
          recalled_at?: string | null
          recalled_by?: string | null
          recipient_id?: string
          recipient_type?: Database["public"]["Enums"]["notification_recipient_type"]
          scheduled_for?: string
          sent_at?: string | null
          status?: Database["public"]["Enums"]["notification_status"]
          template_name?: string
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "notifications_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      payments: {
        Row: {
          amount_cents: number
          created_at: string
          external_transaction_id: string | null
          id: string
          invoice_id: string
          method: string | null
          needs_review: boolean
          net_to_business_cents: number
          note: string | null
          payment_method_details: Json | null
          processed_at: string | null
          provider: Database["public"]["Enums"]["payment_provider"]
          received_date: string | null
          recorded_by: string | null
          reference: string | null
          request_id: string | null
          review_reason: string | null
          status: Database["public"]["Enums"]["payment_status"]
          stripe_charge_id: string | null
          stripe_payment_intent_id: string | null
          stripe_session_id: string | null
          surcharge_cents: number
          tenant_id: string
          tip_cents: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          amount_cents: number
          created_at?: string
          external_transaction_id?: string | null
          id?: string
          invoice_id: string
          method?: string | null
          needs_review?: boolean
          net_to_business_cents: number
          note?: string | null
          payment_method_details?: Json | null
          processed_at?: string | null
          provider: Database["public"]["Enums"]["payment_provider"]
          received_date?: string | null
          recorded_by?: string | null
          reference?: string | null
          request_id?: string | null
          review_reason?: string | null
          status?: Database["public"]["Enums"]["payment_status"]
          stripe_charge_id?: string | null
          stripe_payment_intent_id?: string | null
          stripe_session_id?: string | null
          surcharge_cents?: number
          tenant_id: string
          tip_cents?: number
          updated_at?: string
        }
        Update: {
          amount_cents?: number
          created_at?: string
          external_transaction_id?: string | null
          id?: string
          invoice_id?: string
          method?: string | null
          needs_review?: boolean
          net_to_business_cents?: number
          note?: string | null
          payment_method_details?: Json | null
          processed_at?: string | null
          provider?: Database["public"]["Enums"]["payment_provider"]
          received_date?: string | null
          recorded_by?: string | null
          reference?: string | null
          request_id?: string | null
          review_reason?: string | null
          status?: Database["public"]["Enums"]["payment_status"]
          stripe_charge_id?: string | null
          stripe_payment_intent_id?: string | null
          stripe_session_id?: string | null
          surcharge_cents?: number
          tenant_id?: string
          tip_cents?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "payments_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      photo_employee_reminders: {
        Row: {
          claimed_at: string
          employee_id: string
          error: string | null
          id: string
          initiated_by: string | null
          kind: string
          status: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          claimed_at?: string
          employee_id: string
          error?: string | null
          id?: string
          initiated_by?: string | null
          kind: string
          status?: string
          tenant_id: string
        }
        Update: {
          claimed_at?: string
          employee_id?: string
          error?: string | null
          id?: string
          initiated_by?: string | null
          kind?: string
          status?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "photo_employee_reminders_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "photo_employee_reminders_initiated_by_fkey"
            columns: ["initiated_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "photo_employee_reminders_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      photo_share_links: {
        Row: {
          created_at: string
          created_by: string
          expires_at: string
          id: string
          job_id: string
          photo_ids: string[] | null
          photo_type: string | null
          revoked_at: string | null
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by: string
          expires_at?: string
          id?: string
          job_id: string
          photo_ids?: string[] | null
          photo_type?: string | null
          revoked_at?: string | null
          tenant_id: string
        }
        Update: {
          created_at?: string
          created_by?: string
          expires_at?: string
          id?: string
          job_id?: string
          photo_ids?: string[] | null
          photo_type?: string | null
          revoked_at?: string | null
          tenant_id?: string
        }
        Relationships: []
      }
      photo_share_log: {
        Row: {
          created_at: string
          id: string
          job_id: string
          photo_id: string
          shared_at: string
          shared_by: string | null
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          job_id: string
          photo_id: string
          shared_at?: string
          shared_by?: string | null
          tenant_id: string
        }
        Update: {
          created_at?: string
          id?: string
          job_id?: string
          photo_id?: string
          shared_at?: string
          shared_by?: string | null
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "photo_share_log_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "photo_share_log_photo_id_fkey"
            columns: ["photo_id"]
            isOneToOne: false
            referencedRelation: "job_photos"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "photo_share_log_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      photo_sync_alerts: {
        Row: {
          employee_id: string
          id: string
          kind: string
          opened_at: string
          photo_count: number
          resolved_at: string | null
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          employee_id: string
          id?: string
          kind: string
          opened_at?: string
          photo_count?: number
          resolved_at?: string | null
          tenant_id: string
        }
        Update: {
          employee_id?: string
          id?: string
          kind?: string
          opened_at?: string
          photo_count?: number
          resolved_at?: string | null
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "photo_sync_alerts_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "photo_sync_alerts_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      photo_sync_status: {
        Row: {
          assignment_id: string | null
          compression_enabled: boolean | null
          compression_reason: string | null
          device_id: string
          employee_id: string
          failed_ids: string[]
          id: string
          job_id: string
          last_attempt_at: string | null
          last_error: string | null
          last_success_at: string | null
          observed_at: string
          pending_bytes: number | null
          pending_ids: string[]
          progress_at: string | null
          property_id: string | null
          retry_attempts: number
          review_ids: string[]
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          assignment_id?: string | null
          compression_enabled?: boolean | null
          compression_reason?: string | null
          device_id: string
          employee_id: string
          failed_ids?: string[]
          id?: string
          job_id: string
          last_attempt_at?: string | null
          last_error?: string | null
          last_success_at?: string | null
          observed_at?: string
          pending_bytes?: number | null
          pending_ids?: string[]
          progress_at?: string | null
          property_id?: string | null
          retry_attempts?: number
          review_ids?: string[]
          tenant_id: string
        }
        Update: {
          assignment_id?: string | null
          compression_enabled?: boolean | null
          compression_reason?: string | null
          device_id?: string
          employee_id?: string
          failed_ids?: string[]
          id?: string
          job_id?: string
          last_attempt_at?: string | null
          last_error?: string | null
          last_success_at?: string | null
          observed_at?: string
          pending_bytes?: number | null
          pending_ids?: string[]
          progress_at?: string | null
          property_id?: string | null
          retry_attempts?: number
          review_ids?: string[]
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "photo_sync_status_assignment_id_fkey"
            columns: ["assignment_id"]
            isOneToOne: false
            referencedRelation: "job_employees"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "photo_sync_status_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "photo_sync_status_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "photo_sync_status_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "client_properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "photo_sync_status_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      plan_limits: {
        Row: {
          ai_tokens_monthly: number | null
          created_at: string
          display_name: string
          features: NonNullable<Json>
          max_active_clients: number | null
          max_employees: number | null
          max_monthly_jobs: number | null
          plan_tier: string
          price_cents_monthly: number
          sort_order: number
          stripe_price_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          ai_tokens_monthly?: number | null
          created_at?: string
          display_name: string
          features?: NonNullable<Json>
          max_active_clients?: number | null
          max_employees?: number | null
          max_monthly_jobs?: number | null
          plan_tier: string
          price_cents_monthly: number
          sort_order?: number
          stripe_price_id?: string | null
          updated_at?: string
        }
        Update: {
          ai_tokens_monthly?: number | null
          created_at?: string
          display_name?: string
          features?: NonNullable<Json>
          max_active_clients?: number | null
          max_employees?: number | null
          max_monthly_jobs?: number | null
          plan_tier?: string
          price_cents_monthly?: number
          sort_order?: number
          stripe_price_id?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      platform_audit_log: {
        Row: {
          action: string
          actor_id: string | null
          created_at: string
          id: string
          metadata: NonNullable<Json>
          target_entity_id: string | null
          target_entity_type: string | null
          target_tenant_id: string | null
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_id?: string | null
          created_at?: string
          id?: string
          metadata?: NonNullable<Json>
          target_entity_id?: string | null
          target_entity_type?: string | null
          target_tenant_id?: string | null
        }
        Update: {
          action?: string
          actor_id?: string | null
          created_at?: string
          id?: string
          metadata?: NonNullable<Json>
          target_entity_id?: string | null
          target_entity_type?: string | null
          target_tenant_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "platform_audit_log_target_tenant_id_fkey"
            columns: ["target_tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      practice_identities: {
        Row: {
          created_at: string
          last_entered_at: string | null
          practice_tenant_id: string
          practice_user_id: string
          real_tenant_id: string
          real_user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          last_entered_at?: string | null
          practice_tenant_id: string
          practice_user_id: string
          real_tenant_id: string
          real_user_id: string
        }
        Update: {
          created_at?: string
          last_entered_at?: string | null
          practice_tenant_id?: string
          practice_user_id?: string
          real_tenant_id?: string
          real_user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "practice_identities_practice_tenant_id_fkey"
            columns: ["practice_tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "practice_identities_real_tenant_id_fkey"
            columns: ["real_tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      practice_outbox: {
        Row: {
          body: string
          channel: string
          created_at: string
          created_by: string | null
          id: string
          label: string | null
          recipient: string
          subject: string | null
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          body: string
          channel: string
          created_at?: string
          created_by?: string | null
          id?: string
          label?: string | null
          recipient: string
          subject?: string | null
          tenant_id: string
        }
        Update: {
          body?: string
          channel?: string
          created_at?: string
          created_by?: string | null
          id?: string
          label?: string | null
          recipient?: string
          subject?: string | null
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "practice_outbox_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          address: string | null
          avatar_url: string | null
          created_at: string
          email: string | null
          full_name: string | null
          hourly_rate_cents: number
          id: string
          is_active: boolean
          language: string | null
          phone: string | null
          share_phone_with_team: boolean
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          address?: string | null
          avatar_url?: string | null
          created_at?: string
          email?: string | null
          full_name?: string | null
          hourly_rate_cents?: number
          id: string
          is_active?: boolean
          language?: string | null
          phone?: string | null
          share_phone_with_team?: boolean
          tenant_id: string
          updated_at?: string
        }
        Update: {
          address?: string | null
          avatar_url?: string | null
          created_at?: string
          email?: string | null
          full_name?: string | null
          hourly_rate_cents?: number
          id?: string
          is_active?: boolean
          language?: string | null
          phone?: string | null
          share_phone_with_team?: boolean
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "profiles_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      property_inventory_items: {
        Row: {
          created_at: string
          id: string
          is_active: boolean
          kind: string
          name: string
          name_uk: string | null
          position: number
          property_id: string
          tenant_id: string
          unit: string | null
          unit_uk: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          is_active?: boolean
          kind?: string
          name: string
          name_uk?: string | null
          position?: number
          property_id: string
          tenant_id: string
          unit?: string | null
          unit_uk?: string | null
        }
        Update: {
          created_at?: string
          id?: string
          is_active?: boolean
          kind?: string
          name?: string
          name_uk?: string | null
          position?: number
          property_id?: string
          tenant_id?: string
          unit?: string | null
          unit_uk?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "property_inventory_items_property_id_fkey"
            columns: ["property_id"]
            isOneToOne: false
            referencedRelation: "client_properties"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "property_inventory_items_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      property_specs: {
        Row: {
          access_notes: string | null
          bathrooms: number | null
          bedrooms: number | null
          client_id: string
          created_at: string
          id: string
          key_location: string | null
          parking_notes: string | null
          pets: string | null
          special_instructions: string | null
          square_footage: number | null
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          access_notes?: string | null
          bathrooms?: number | null
          bedrooms?: number | null
          client_id: string
          created_at?: string
          id?: string
          key_location?: string | null
          parking_notes?: string | null
          pets?: string | null
          special_instructions?: string | null
          square_footage?: number | null
          tenant_id?: string
          updated_at?: string
        }
        Update: {
          access_notes?: string | null
          bathrooms?: number | null
          bedrooms?: number | null
          client_id?: string
          created_at?: string
          id?: string
          key_location?: string | null
          parking_notes?: string | null
          pets?: string | null
          special_instructions?: string | null
          square_footage?: number | null
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "property_specs_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: true
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
        ]
      }
      push_subscriptions: {
        Row: {
          auth: string
          client_id: string | null
          created_at: string
          device_id: string | null
          endpoint: string
          id: string
          last_used_at: string | null
          p256dh: string
          permission_state: string | null
          registration_checked_at: string | null
          tenant_id: string | null
          user_agent: string | null
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          auth: string
          client_id?: string | null
          created_at?: string
          device_id?: string | null
          endpoint: string
          id?: string
          last_used_at?: string | null
          p256dh: string
          permission_state?: string | null
          registration_checked_at?: string | null
          tenant_id?: string | null
          user_agent?: string | null
          user_id?: string | null
        }
        Update: {
          auth?: string
          client_id?: string | null
          created_at?: string
          device_id?: string | null
          endpoint?: string
          id?: string
          last_used_at?: string | null
          p256dh?: string
          permission_state?: string | null
          registration_checked_at?: string | null
          tenant_id?: string | null
          user_agent?: string | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "push_subscriptions_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "push_subscriptions_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      quote_templates: {
        Row: {
          body_html: string
          created_at: string
          footer_html: string
          header_html: string
          id: string
          is_default: boolean
          name: string
          service_type_id: string | null
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          body_html?: string
          created_at?: string
          footer_html?: string
          header_html?: string
          id?: string
          is_default?: boolean
          name: string
          service_type_id?: string | null
          tenant_id: string
          updated_at?: string
        }
        Update: {
          body_html?: string
          created_at?: string
          footer_html?: string
          header_html?: string
          id?: string
          is_default?: boolean
          name?: string
          service_type_id?: string | null
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "quote_templates_service_type_id_fkey"
            columns: ["service_type_id"]
            isOneToOne: false
            referencedRelation: "service_types"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quote_templates_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      reminder_preferences: {
        Row: {
          channels: string[]
          client_id: string | null
          created_at: string
          enabled: boolean
          id: string
          lead_minutes: number[]
          tenant_id: string
          updated_at: string
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          channels?: string[]
          client_id?: string | null
          created_at?: string
          enabled?: boolean
          id?: string
          lead_minutes?: number[]
          tenant_id: string
          updated_at?: string
          user_id?: string | null
        }
        Update: {
          channels?: string[]
          client_id?: string | null
          created_at?: string
          enabled?: boolean
          id?: string
          lead_minutes?: number[]
          tenant_id?: string
          updated_at?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "reminder_preferences_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reminder_preferences_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      schedule_cancel_notices: {
        Row: {
          cleaners: NonNullable<Json>
          client_id: string | null
          created_at: string
          created_by: string | null
          id: string
          job_id: string
          processed_at: string | null
          scheduled_end: string
          scheduled_start: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          cleaners?: NonNullable<Json>
          client_id?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          job_id: string
          processed_at?: string | null
          scheduled_end: string
          scheduled_start: string
          tenant_id: string
        }
        Update: {
          cleaners?: NonNullable<Json>
          client_id?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          job_id?: string
          processed_at?: string | null
          scheduled_end?: string
          scheduled_start?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "schedule_cancel_notices_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      schedule_team_order: {
        Row: {
          employee_ids: string[]
          tenant_id: string
          updated_at: string
          updated_by: string | null
        }
        ComputedFields: never
        Insert: {
          employee_ids?: string[]
          tenant_id: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          employee_ids?: string[]
          tenant_id?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "schedule_team_order_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      service_type_inventory_recipes: {
        Row: {
          created_at: string
          id: string
          inventory_item_id: string
          quantity_per_job: number
          service_type_id: string
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          inventory_item_id: string
          quantity_per_job?: number
          service_type_id: string
          tenant_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          inventory_item_id?: string
          quantity_per_job?: number
          service_type_id?: string
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "service_type_inventory_recipes_inventory_item_id_fkey"
            columns: ["inventory_item_id"]
            isOneToOne: false
            referencedRelation: "inventory_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "service_type_inventory_recipes_service_type_id_fkey"
            columns: ["service_type_id"]
            isOneToOne: false
            referencedRelation: "service_types"
            referencedColumns: ["id"]
          },
        ]
      }
      service_types: {
        Row: {
          active: boolean
          color: string
          created_at: string
          default_duration_minutes: number
          default_price_cents: number
          description: string | null
          id: string
          is_taxable: boolean
          kind: Database["public"]["Enums"]["service_kind"]
          name: string
          sop_steps: NonNullable<Json>
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          color?: string
          created_at?: string
          default_duration_minutes?: number
          default_price_cents?: number
          description?: string | null
          id?: string
          is_taxable?: boolean
          kind: Database["public"]["Enums"]["service_kind"]
          name: string
          sop_steps?: NonNullable<Json>
          tenant_id: string
        }
        Update: {
          active?: boolean
          color?: string
          created_at?: string
          default_duration_minutes?: number
          default_price_cents?: number
          description?: string | null
          id?: string
          is_taxable?: boolean
          kind?: Database["public"]["Enums"]["service_kind"]
          name?: string
          sop_steps?: NonNullable<Json>
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "service_types_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      shift_swap_requests: {
        Row: {
          created_at: string
          id: string
          job_id: string
          proposed_covering_employee_id: string | null
          reason: string | null
          requesting_employee_id: string
          reviewed_at: string | null
          reviewed_by: string | null
          status: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          job_id: string
          proposed_covering_employee_id?: string | null
          reason?: string | null
          requesting_employee_id: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
          tenant_id: string
        }
        Update: {
          created_at?: string
          id?: string
          job_id?: string
          proposed_covering_employee_id?: string | null
          reason?: string | null
          requesting_employee_id?: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "shift_swap_requests_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shift_swap_requests_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      sms_attachments: {
        Row: {
          content_type: string
          id: string
          media_index: number
          message_id: string
          status: string
          storage_path: string | null
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          content_type: string
          id?: string
          media_index: number
          message_id: string
          status: string
          storage_path?: string | null
          tenant_id: string
        }
        Update: {
          content_type?: string
          id?: string
          media_index?: number
          message_id?: string
          status?: string
          storage_path?: string | null
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "sms_attachment_business_message"
            columns: ["tenant_id", "message_id"]
            isOneToOne: false
            referencedRelation: "sms_incoming_receipts"
            referencedColumns: ["tenant_id", "message_id"]
          },
          {
            foreignKeyName: "sms_attachments_message_id_fkey"
            columns: ["message_id"]
            isOneToOne: false
            referencedRelation: "sms_messages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sms_attachments_message_id_fkey1"
            columns: ["message_id"]
            isOneToOne: false
            referencedRelation: "sms_incoming_receipts"
            referencedColumns: ["message_id"]
          },
          {
            foreignKeyName: "sms_attachments_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      sms_incoming_config: {
        Row: {
          account_sid: string
          auth_token_secret_name: string
          connector_secret_name: string
          enabled: boolean
          phone_number: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          account_sid: string
          auth_token_secret_name: string
          connector_secret_name: string
          enabled?: boolean
          phone_number: string
          tenant_id: string
        }
        Update: {
          account_sid?: string
          auth_token_secret_name?: string
          connector_secret_name?: string
          enabled?: boolean
          phone_number?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "sms_incoming_config_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      sms_incoming_receipts: {
        Row: {
          complete: boolean
          employee_id: string | null
          media_count: number
          message_id: string
          notification_status: string
          sender_kind: string
          tenant_id: string
          twilio_sid: string
        }
        ComputedFields: never
        Insert: {
          complete?: boolean
          employee_id?: string | null
          media_count: number
          message_id: string
          notification_status?: string
          sender_kind: string
          tenant_id: string
          twilio_sid: string
        }
        Update: {
          complete?: boolean
          employee_id?: string | null
          media_count?: number
          message_id?: string
          notification_status?: string
          sender_kind?: string
          tenant_id?: string
          twilio_sid?: string
        }
        Relationships: [
          {
            foreignKeyName: "sms_incoming_receipts_message_id_fkey"
            columns: ["message_id"]
            isOneToOne: true
            referencedRelation: "sms_messages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sms_incoming_receipts_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      sms_messages: {
        Row: {
          attempt_at: string | null
          body: string
          client_id: string | null
          created_at: string
          direction: string
          error_message: string | null
          from_number: string
          id: string
          read_at: string | null
          read_by: string | null
          send_key: string | null
          sent_by: string | null
          status: string
          tenant_id: string
          to_number: string
          twilio_sid: string | null
        }
        ComputedFields: never
        Insert: {
          attempt_at?: string | null
          body: string
          client_id?: string | null
          created_at?: string
          direction: string
          error_message?: string | null
          from_number: string
          id?: string
          read_at?: string | null
          read_by?: string | null
          send_key?: string | null
          sent_by?: string | null
          status?: string
          tenant_id: string
          to_number: string
          twilio_sid?: string | null
        }
        Update: {
          attempt_at?: string | null
          body?: string
          client_id?: string | null
          created_at?: string
          direction?: string
          error_message?: string | null
          from_number?: string
          id?: string
          read_at?: string | null
          read_by?: string | null
          send_key?: string | null
          sent_by?: string | null
          status?: string
          tenant_id?: string
          to_number?: string
          twilio_sid?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "sms_messages_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sms_messages_sent_by_fkey"
            columns: ["sent_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sms_messages_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      sms_outgoing_attachments: {
        Row: {
          byte_size: number
          content_type: string
          created_at: string
          id: string
          media_index: number
          message_id: string
          storage_path: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          byte_size: number
          content_type: string
          created_at?: string
          id?: string
          media_index: number
          message_id: string
          storage_path: string
          tenant_id: string
        }
        Update: {
          byte_size?: number
          content_type?: string
          created_at?: string
          id?: string
          media_index?: number
          message_id?: string
          storage_path?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "sms_outgoing_attachments_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sms_outgoing_attachments_tenant_id_message_id_fkey"
            columns: ["tenant_id", "message_id"]
            isOneToOne: false
            referencedRelation: "sms_messages"
            referencedColumns: ["tenant_id", "id"]
          },
        ]
      }
      sms_outgoing_setting_events: {
        Row: {
          campaign_confirmed: boolean
          changed_at: string
          changed_by: string
          enabled: boolean
          id: string
          setting: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          campaign_confirmed?: boolean
          changed_at?: string
          changed_by: string
          enabled: boolean
          id?: string
          setting?: string
          tenant_id: string
        }
        Update: {
          campaign_confirmed?: boolean
          changed_at?: string
          changed_by?: string
          enabled?: boolean
          id?: string
          setting?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "sms_outgoing_setting_events_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      sms_outgoing_settings: {
        Row: {
          mms_changed_at: string | null
          mms_changed_by: string | null
          mms_enabled: boolean
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          mms_changed_at?: string | null
          mms_changed_by?: string | null
          mms_enabled?: boolean
          tenant_id: string
        }
        Update: {
          mms_changed_at?: string | null
          mms_changed_by?: string | null
          mms_enabled?: boolean
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "sms_outgoing_settings_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      sop_attachments: {
        Row: {
          caption: string | null
          id: string
          original_filename: string
          sop_id: string
          storage_path: string
          tenant_id: string
          uploaded_at: string
          uploaded_by: string | null
        }
        ComputedFields: never
        Insert: {
          caption?: string | null
          id?: string
          original_filename: string
          sop_id: string
          storage_path: string
          tenant_id: string
          uploaded_at?: string
          uploaded_by?: string | null
        }
        Update: {
          caption?: string | null
          id?: string
          original_filename?: string
          sop_id?: string
          storage_path?: string
          tenant_id?: string
          uploaded_at?: string
          uploaded_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "sop_attachments_sop_id_fkey"
            columns: ["sop_id"]
            isOneToOne: false
            referencedRelation: "sops"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sop_attachments_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      sop_reviews: {
        Row: {
          employee_id: string
          id: string
          job_id: string | null
          reviewed_at: string
          sop_id: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          employee_id: string
          id?: string
          job_id?: string | null
          reviewed_at?: string
          sop_id: string
          tenant_id: string
        }
        Update: {
          employee_id?: string
          id?: string
          job_id?: string | null
          reviewed_at?: string
          sop_id?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "sop_reviews_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sop_reviews_sop_id_fkey"
            columns: ["sop_id"]
            isOneToOne: false
            referencedRelation: "sops"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sop_reviews_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      sop_steps: {
        Row: {
          created_at: string
          description: string | null
          description_uk: string | null
          id: string
          reference_photo_path: string | null
          sop_id: string
          step_number: number
          tenant_id: string
          title: string
          title_uk: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          description?: string | null
          description_uk?: string | null
          id?: string
          reference_photo_path?: string | null
          sop_id: string
          step_number: number
          tenant_id: string
          title: string
          title_uk?: string | null
        }
        Update: {
          created_at?: string
          description?: string | null
          description_uk?: string | null
          id?: string
          reference_photo_path?: string | null
          sop_id?: string
          step_number?: number
          tenant_id?: string
          title?: string
          title_uk?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "sop_steps_sop_id_fkey"
            columns: ["sop_id"]
            isOneToOne: false
            referencedRelation: "sops"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sop_steps_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      sops: {
        Row: {
          created_at: string
          description: string | null
          description_uk: string | null
          id: string
          is_active: boolean
          name: string
          name_uk: string | null
          service_type_id: string
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          description?: string | null
          description_uk?: string | null
          id?: string
          is_active?: boolean
          name: string
          name_uk?: string | null
          service_type_id: string
          tenant_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          description?: string | null
          description_uk?: string | null
          id?: string
          is_active?: boolean
          name?: string
          name_uk?: string | null
          service_type_id?: string
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "sops_service_type_id_fkey"
            columns: ["service_type_id"]
            isOneToOne: false
            referencedRelation: "service_types"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sops_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      staff_invites: {
        Row: {
          email: string
          error: string | null
          invited_by: string | null
          last_attempt_at: string
          message_id: string | null
          profile_id: string
          revoked_at: string | null
          sent_at: string | null
          status: string
          tenant_id: string
          token_expires_at: string | null
          token_hash: string | null
          token_issued_at: string | null
        }
        ComputedFields: never
        Insert: {
          email: string
          error?: string | null
          invited_by?: string | null
          last_attempt_at?: string
          message_id?: string | null
          profile_id: string
          revoked_at?: string | null
          sent_at?: string | null
          status: string
          tenant_id: string
          token_expires_at?: string | null
          token_hash?: string | null
          token_issued_at?: string | null
        }
        Update: {
          email?: string
          error?: string | null
          invited_by?: string | null
          last_attempt_at?: string
          message_id?: string | null
          profile_id?: string
          revoked_at?: string | null
          sent_at?: string | null
          status?: string
          tenant_id?: string
          token_expires_at?: string | null
          token_hash?: string | null
          token_issued_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "staff_invites_profile_id_fkey"
            columns: ["profile_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "staff_invites_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      subscription_invoices: {
        Row: {
          amount_due_cents: number
          amount_paid_cents: number
          created_at: string
          currency: string
          environment: string
          hosted_invoice_url: string | null
          id: string
          invoice_pdf: string | null
          period_end: string | null
          period_start: string | null
          status: string
          stripe_customer_id: string | null
          stripe_invoice_id: string
          stripe_subscription_id: string | null
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          amount_due_cents?: number
          amount_paid_cents?: number
          created_at?: string
          currency?: string
          environment?: string
          hosted_invoice_url?: string | null
          id?: string
          invoice_pdf?: string | null
          period_end?: string | null
          period_start?: string | null
          status: string
          stripe_customer_id?: string | null
          stripe_invoice_id: string
          stripe_subscription_id?: string | null
          tenant_id: string
          updated_at?: string
        }
        Update: {
          amount_due_cents?: number
          amount_paid_cents?: number
          created_at?: string
          currency?: string
          environment?: string
          hosted_invoice_url?: string | null
          id?: string
          invoice_pdf?: string | null
          period_end?: string | null
          period_start?: string | null
          status?: string
          stripe_customer_id?: string | null
          stripe_invoice_id?: string
          stripe_subscription_id?: string | null
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "subscription_invoices_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      supply_request_items: {
        Row: {
          created_at: string
          id: string
          inventory_item_id: string | null
          item_name: string
          quantity: number
          request_id: string
          tenant_id: string
          unit: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          inventory_item_id?: string | null
          item_name: string
          quantity: number
          request_id: string
          tenant_id: string
          unit?: string | null
        }
        Update: {
          created_at?: string
          id?: string
          inventory_item_id?: string | null
          item_name?: string
          quantity?: number
          request_id?: string
          tenant_id?: string
          unit?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "supply_request_items_inventory_item_id_fkey"
            columns: ["inventory_item_id"]
            isOneToOne: false
            referencedRelation: "inventory_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "supply_request_items_request_id_fkey"
            columns: ["request_id"]
            isOneToOne: false
            referencedRelation: "supply_requests"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "supply_request_items_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      supply_requests: {
        Row: {
          created_at: string
          id: string
          job_id: string
          notes: string | null
          requested_by: string | null
          review_notes: string | null
          reviewed_at: string | null
          reviewed_by: string | null
          status: Database["public"]["Enums"]["supply_request_status"]
          tenant_id: string
          updated_at: string
          urgency: Database["public"]["Enums"]["supply_request_urgency"]
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          job_id: string
          notes?: string | null
          requested_by?: string | null
          review_notes?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: Database["public"]["Enums"]["supply_request_status"]
          tenant_id: string
          updated_at?: string
          urgency?: Database["public"]["Enums"]["supply_request_urgency"]
        }
        Update: {
          created_at?: string
          id?: string
          job_id?: string
          notes?: string | null
          requested_by?: string | null
          review_notes?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: Database["public"]["Enums"]["supply_request_status"]
          tenant_id?: string
          updated_at?: string
          urgency?: Database["public"]["Enums"]["supply_request_urgency"]
        }
        Relationships: [
          {
            foreignKeyName: "supply_requests_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "supply_requests_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      team_messages: {
        Row: {
          body: string
          created_at: string
          id: string
          read_at: string | null
          recipient_id: string | null
          sender_id: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          body: string
          created_at?: string
          id?: string
          read_at?: string | null
          recipient_id?: string | null
          sender_id: string
          tenant_id: string
        }
        Update: {
          body?: string
          created_at?: string
          id?: string
          read_at?: string | null
          recipient_id?: string | null
          sender_id?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "team_messages_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      tenant_subscriptions: {
        Row: {
          cancel_at_period_end: boolean
          created_at: string
          current_period_end: string | null
          current_period_start: string | null
          environment: string
          id: string
          plan_tier: string
          price_id: string
          status: string
          stripe_customer_id: string
          stripe_subscription_id: string
          tenant_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          cancel_at_period_end?: boolean
          created_at?: string
          current_period_end?: string | null
          current_period_start?: string | null
          environment?: string
          id?: string
          plan_tier: string
          price_id: string
          status?: string
          stripe_customer_id: string
          stripe_subscription_id: string
          tenant_id: string
          updated_at?: string
        }
        Update: {
          cancel_at_period_end?: boolean
          created_at?: string
          current_period_end?: string | null
          current_period_start?: string | null
          environment?: string
          id?: string
          plan_tier?: string
          price_id?: string
          status?: string
          stripe_customer_id?: string
          stripe_subscription_id?: string
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "tenant_subscriptions_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      tenants: {
        Row: {
          address: string | null
          ai_assistant_enabled: boolean
          business_email: string | null
          business_hours: Json | null
          business_phone: string | null
          card_surcharge_bp: number
          card_surcharge_enabled: boolean
          created_at: string
          gps_retention_days: number
          historical_cleanup_at: string | null
          historical_cleanup_by: string | null
          historical_cleanup_count: number | null
          hourly_rate_cents: number
          id: string
          invoice_footer: string | null
          invoice_message_default: string | null
          invoice_prefix: string | null
          invoice_series: string | null
          invoice_terms_default: string | null
          invoicing_activation_date: string | null
          invoicing_activation_set_at: string | null
          invoicing_activation_set_by: string | null
          is_practice: boolean
          late_fee_percent: number | null
          legal_name: string | null
          locale: string
          logo_url: string | null
          name: string
          onboarding_completed: boolean
          payment_terms_days: number | null
          plan_tier: string
          practice_of: string | null
          primary_color: string | null
          quiet_hours: Json | null
          reminder_lead_hours: number
          signed_up_at: string
          slug: string
          stripe_customer_id: string | null
          subscription_status: string | null
          subscription_status_changed_at: string | null
          timezone: string
          track_gps: boolean
          website: string | null
        }
        ComputedFields: never
        Insert: {
          address?: string | null
          ai_assistant_enabled?: boolean
          business_email?: string | null
          business_hours?: Json | null
          business_phone?: string | null
          card_surcharge_bp?: number
          card_surcharge_enabled?: boolean
          created_at?: string
          gps_retention_days?: number
          historical_cleanup_at?: string | null
          historical_cleanup_by?: string | null
          historical_cleanup_count?: number | null
          hourly_rate_cents?: number
          id?: string
          invoice_footer?: string | null
          invoice_message_default?: string | null
          invoice_prefix?: string | null
          invoice_series?: string | null
          invoice_terms_default?: string | null
          invoicing_activation_date?: string | null
          invoicing_activation_set_at?: string | null
          invoicing_activation_set_by?: string | null
          is_practice?: boolean
          late_fee_percent?: number | null
          legal_name?: string | null
          locale?: string
          logo_url?: string | null
          name: string
          onboarding_completed?: boolean
          payment_terms_days?: number | null
          plan_tier?: string
          practice_of?: string | null
          primary_color?: string | null
          quiet_hours?: Json | null
          reminder_lead_hours?: number
          signed_up_at?: string
          slug: string
          stripe_customer_id?: string | null
          subscription_status?: string | null
          subscription_status_changed_at?: string | null
          timezone?: string
          track_gps?: boolean
          website?: string | null
        }
        Update: {
          address?: string | null
          ai_assistant_enabled?: boolean
          business_email?: string | null
          business_hours?: Json | null
          business_phone?: string | null
          card_surcharge_bp?: number
          card_surcharge_enabled?: boolean
          created_at?: string
          gps_retention_days?: number
          historical_cleanup_at?: string | null
          historical_cleanup_by?: string | null
          historical_cleanup_count?: number | null
          hourly_rate_cents?: number
          id?: string
          invoice_footer?: string | null
          invoice_message_default?: string | null
          invoice_prefix?: string | null
          invoice_series?: string | null
          invoice_terms_default?: string | null
          invoicing_activation_date?: string | null
          invoicing_activation_set_at?: string | null
          invoicing_activation_set_by?: string | null
          is_practice?: boolean
          late_fee_percent?: number | null
          legal_name?: string | null
          locale?: string
          logo_url?: string | null
          name?: string
          onboarding_completed?: boolean
          payment_terms_days?: number | null
          plan_tier?: string
          practice_of?: string | null
          primary_color?: string | null
          quiet_hours?: Json | null
          reminder_lead_hours?: number
          signed_up_at?: string
          slug?: string
          stripe_customer_id?: string | null
          subscription_status?: string | null
          subscription_status_changed_at?: string | null
          timezone?: string
          track_gps?: boolean
          website?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "tenants_practice_of_fkey"
            columns: ["practice_of"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      time_entries: {
        Row: {
          clock_in_accuracy_meters: number | null
          clock_in_latitude: number | null
          clock_in_longitude: number | null
          clock_out_accuracy_meters: number | null
          clock_out_latitude: number | null
          clock_out_longitude: number | null
          consent_given_at: string | null
          ended_at: string | null
          id: string
          job_id: string
          notes: string | null
          started_at: string
          tenant_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          clock_in_accuracy_meters?: number | null
          clock_in_latitude?: number | null
          clock_in_longitude?: number | null
          clock_out_accuracy_meters?: number | null
          clock_out_latitude?: number | null
          clock_out_longitude?: number | null
          consent_given_at?: string | null
          ended_at?: string | null
          id?: string
          job_id: string
          notes?: string | null
          started_at?: string
          tenant_id: string
          user_id: string
        }
        Update: {
          clock_in_accuracy_meters?: number | null
          clock_in_latitude?: number | null
          clock_in_longitude?: number | null
          clock_out_accuracy_meters?: number | null
          clock_out_latitude?: number | null
          clock_out_longitude?: number | null
          consent_given_at?: string | null
          ended_at?: string | null
          id?: string
          job_id?: string
          notes?: string | null
          started_at?: string
          tenant_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_entries_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "time_entries_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      time_off_requests: {
        Row: {
          created_at: string
          employee_id: string
          employee_reply: string | null
          employee_reply_en: string | null
          end_date: string
          id: string
          owner_question: string | null
          questioned_at: string | null
          questioned_by: string | null
          reason: string
          reason_en: string | null
          replied_at: string | null
          reviewed_at: string | null
          reviewed_by: string | null
          start_date: string
          status: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          employee_id: string
          employee_reply?: string | null
          employee_reply_en?: string | null
          end_date: string
          id?: string
          owner_question?: string | null
          questioned_at?: string | null
          questioned_by?: string | null
          reason: string
          reason_en?: string | null
          replied_at?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          start_date: string
          status?: string
          tenant_id: string
        }
        Update: {
          created_at?: string
          employee_id?: string
          employee_reply?: string | null
          employee_reply_en?: string | null
          end_date?: string
          id?: string
          owner_question?: string | null
          questioned_at?: string | null
          questioned_by?: string | null
          reason?: string
          reason_en?: string | null
          replied_at?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          start_date?: string
          status?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "time_off_requests_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      timesheet_correction_history: {
        Row: {
          corrected_at: string
          corrected_values: NonNullable<Json>
          editor_id: string
          employee_id: string
          id: string
          job_id: string | null
          original_values: NonNullable<Json>
          reason: string
          tenant_id: string
        }
        ComputedFields: never
        Insert: {
          corrected_at?: string
          corrected_values: NonNullable<Json>
          editor_id: string
          employee_id: string
          id?: string
          job_id?: string | null
          original_values: NonNullable<Json>
          reason: string
          tenant_id: string
        }
        Update: {
          corrected_at?: string
          corrected_values?: NonNullable<Json>
          editor_id?: string
          employee_id?: string
          id?: string
          job_id?: string | null
          original_values?: NonNullable<Json>
          reason?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "timesheet_correction_history_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "timesheet_correction_history_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "timesheet_correction_history_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      tips: {
        Row: {
          amount_cents: number
          clean_date: string | null
          client_id: string | null
          created_at: string
          distribution_status: string
          eligible_employee_ids: string[]
          employee_id: string | null
          employee_released: boolean
          id: string
          invoice_id: string | null
          job_id: string | null
          note: string | null
          paid: boolean
          paid_out_date: string | null
          payment_id: string | null
          payment_method: string | null
          payroll_period_start: string | null
          property_name: string | null
          received_date: string | null
          released_at: string | null
          released_by: string | null
          source: string
          tenant_id: string
          total_tip_cents: number | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          amount_cents: number
          clean_date?: string | null
          client_id?: string | null
          created_at?: string
          distribution_status?: string
          eligible_employee_ids?: string[]
          employee_id?: string | null
          employee_released?: boolean
          id?: string
          invoice_id?: string | null
          job_id?: string | null
          note?: string | null
          paid?: boolean
          paid_out_date?: string | null
          payment_id?: string | null
          payment_method?: string | null
          payroll_period_start?: string | null
          property_name?: string | null
          received_date?: string | null
          released_at?: string | null
          released_by?: string | null
          source?: string
          tenant_id: string
          total_tip_cents?: number | null
          updated_at?: string
        }
        Update: {
          amount_cents?: number
          clean_date?: string | null
          client_id?: string | null
          created_at?: string
          distribution_status?: string
          eligible_employee_ids?: string[]
          employee_id?: string | null
          employee_released?: boolean
          id?: string
          invoice_id?: string | null
          job_id?: string | null
          note?: string | null
          paid?: boolean
          paid_out_date?: string | null
          payment_id?: string | null
          payment_method?: string | null
          payroll_period_start?: string | null
          property_name?: string | null
          received_date?: string | null
          released_at?: string | null
          released_by?: string | null
          source?: string
          tenant_id?: string
          total_tip_cents?: number | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "tips_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tips_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tips_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tips_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tips_payment_id_fkey"
            columns: ["payment_id"]
            isOneToOne: false
            referencedRelation: "payments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tips_released_by_fkey"
            columns: ["released_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tips_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      user_roles: {
        Row: {
          id: string
          role: Database["public"]["Enums"]["app_role"]
          tenant_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          id?: string
          role: Database["public"]["Enums"]["app_role"]
          tenant_id: string
          user_id: string
        }
        Update: {
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          tenant_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "user_roles_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      voice_agent_config: {
        Row: {
          business_hours: NonNullable<Json>
          created_at: string
          enabled: boolean
          forward_number: string | null
          greeting: string
          id: string
          language: string
          system_prompt: string
          tenant_id: string
          twilio_phone_number: string | null
          updated_at: string
          voice: string
        }
        ComputedFields: never
        Insert: {
          business_hours?: NonNullable<Json>
          created_at?: string
          enabled?: boolean
          forward_number?: string | null
          greeting?: string
          id?: string
          language?: string
          system_prompt?: string
          tenant_id: string
          twilio_phone_number?: string | null
          updated_at?: string
          voice?: string
        }
        Update: {
          business_hours?: NonNullable<Json>
          created_at?: string
          enabled?: boolean
          forward_number?: string | null
          greeting?: string
          id?: string
          language?: string
          system_prompt?: string
          tenant_id?: string
          twilio_phone_number?: string | null
          updated_at?: string
          voice?: string
        }
        Relationships: [
          {
            foreignKeyName: "voice_agent_config_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      voice_call_turns: {
        Row: {
          call_id: string
          content: string | null
          created_at: string
          id: string
          role: string
          seq: number
          tenant_id: string
          tool_args: Json | null
          tool_name: string | null
          tool_result: Json | null
        }
        ComputedFields: never
        Insert: {
          call_id: string
          content?: string | null
          created_at?: string
          id?: string
          role: string
          seq: number
          tenant_id: string
          tool_args?: Json | null
          tool_name?: string | null
          tool_result?: Json | null
        }
        Update: {
          call_id?: string
          content?: string | null
          created_at?: string
          id?: string
          role?: string
          seq?: number
          tenant_id?: string
          tool_args?: Json | null
          tool_name?: string | null
          tool_result?: Json | null
        }
        Relationships: [
          {
            foreignKeyName: "voice_call_turns_call_id_fkey"
            columns: ["call_id"]
            isOneToOne: false
            referencedRelation: "voice_calls"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "voice_call_turns_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      voice_calls: {
        Row: {
          call_sid: string
          created_at: string
          direction: string
          duration_sec: number | null
          ended_at: string | null
          from_number: string | null
          id: string
          lead_id: string | null
          recording_sid: string | null
          recording_url: string | null
          started_at: string
          status: string
          summary: string | null
          tenant_id: string
          to_number: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          call_sid: string
          created_at?: string
          direction?: string
          duration_sec?: number | null
          ended_at?: string | null
          from_number?: string | null
          id?: string
          lead_id?: string | null
          recording_sid?: string | null
          recording_url?: string | null
          started_at?: string
          status?: string
          summary?: string | null
          tenant_id: string
          to_number?: string | null
          updated_at?: string
        }
        Update: {
          call_sid?: string
          created_at?: string
          direction?: string
          duration_sec?: number | null
          ended_at?: string | null
          from_number?: string | null
          id?: string
          lead_id?: string | null
          recording_sid?: string | null
          recording_url?: string | null
          started_at?: string
          status?: string
          summary?: string | null
          tenant_id?: string
          to_number?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "voice_calls_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "voice_calls_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      website_ack_settings: {
        Row: {
          accent_color: string | null
          business_name: string | null
          changed_at: string | null
          changed_by: string | null
          enabled: boolean
          logo_url: string | null
          max_per_address_per_day: number
          max_per_day: number
          phone: string | null
          reply_to: string | null
          sign_off: string | null
          tenant_id: string
          website: string | null
        }
        ComputedFields: never
        Insert: {
          accent_color?: string | null
          business_name?: string | null
          changed_at?: string | null
          changed_by?: string | null
          enabled?: boolean
          logo_url?: string | null
          max_per_address_per_day?: number
          max_per_day?: number
          phone?: string | null
          reply_to?: string | null
          sign_off?: string | null
          tenant_id: string
          website?: string | null
        }
        Update: {
          accent_color?: string | null
          business_name?: string | null
          changed_at?: string | null
          changed_by?: string | null
          enabled?: boolean
          logo_url?: string | null
          max_per_address_per_day?: number
          max_per_day?: number
          phone?: string | null
          reply_to?: string | null
          sign_off?: string | null
          tenant_id?: string
          website?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "website_ack_settings_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      work_clock_entries: {
        Row: {
          activity_type: string
          description: string
          ended_at: string | null
          id: string
          job_id: string | null
          kind: string
          resume_job_id: string | null
          resume_visit_job_id: string | null
          started_at: string
          tenant_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          activity_type?: string
          description: string
          ended_at?: string | null
          id?: string
          job_id?: string | null
          kind: string
          resume_job_id?: string | null
          resume_visit_job_id?: string | null
          started_at?: string
          tenant_id: string
          user_id: string
        }
        Update: {
          activity_type?: string
          description?: string
          ended_at?: string | null
          id?: string
          job_id?: string | null
          kind?: string
          resume_job_id?: string | null
          resume_visit_job_id?: string | null
          started_at?: string
          tenant_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "work_clock_entries_job_id_fkey"
            columns: ["job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "work_clock_entries_resume_job_id_fkey"
            columns: ["resume_job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "work_clock_entries_resume_visit_job_id_fkey"
            columns: ["resume_visit_job_id"]
            isOneToOne: false
            referencedRelation: "jobs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "work_clock_entries_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "work_clock_entries_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      _auto_invoice_for_job: { Args: { _job_id: string }; Returns: string }
      _client_name: { Args: { _client_id: string }; Returns: string }
      _enqueue_employee_appointment_reminder: {
        Args: {
          _employee: string
          _job: string
          _start: string
          _tenant: string
        }
        Returns: undefined
      }
      _invoice_service_date: {
        Args: { _created: string; _id: string; _issue: string; _job: string }
        Returns: string
      }
      _practice_job: {
        Args: {
          _client: string
          _crew: string[]
          _day: string
          _done: boolean
          _hours: number
          _notes?: string
          _price: number
          _property: string
          _start: string
          _svc: string
          _t: string
        }
        Returns: string
      }
      _practice_pay: {
        Args: {
          _inv: string
          _method: string
          _note: string
          _received: string
          _reference: string
          _tip?: number
        }
        Returns: string
      }
      _practice_send: {
        Args: { _due?: string; _inv: string; _issue: string }
        Returns: undefined
      }
      _practice_wipe: { Args: { _t: string }; Returns: undefined }
      _reports_can_cpni: { Args: Record<PropertyKey, never>; Returns: boolean }
      _reports_finance_guard: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
      _reports_guard: { Args: Record<PropertyKey, never>; Returns: undefined }
      admin_correct_drive: {
        Args: {
          _employee: string
          _end: string
          _expected: Json
          _from: string
          _original_end: string
          _original_start: string
          _reason?: string
          _source: string
          _source_id: string
          _start: string
          _to: string
        }
        Returns: string
      }
      admin_correct_timesheet: {
        Args: {
          _employee: string
          _from: string
          _job: string
          _original: Json
          _reason: string
          _records: Json
          _status: string
          _to: string
          _visits: Json
        }
        Returns: string
      }
      admin_delete_visit: {
        Args: { _expected: Json; _reason: string; _visit: string }
        Returns: Json
      }
      admin_get_tenant: { Args: { _tenant: string }; Returns: Json }
      admin_list_tenants: {
        Args: Record<PropertyKey, never>
        Returns: {
          business_email: string
          client_count: number
          created_at: string
          id: string
          job_count: number
          last_activity_at: string
          name: string
          onboarding_completed: boolean
          paid_invoice_count: number
          plan_tier: string
          slug: string
          total_revenue_cents: number
          user_count: number
        }[]
      }
      admin_platform_stats: { Args: Record<PropertyKey, never>; Returns: Json }
      admin_quick_edit_visit: {
        Args: {
          _arrived: string
          _employee: string
          _expected: Json
          _job: string
          _left: string
          _reason: string
          _visit: string
        }
        Returns: string
      }
      admin_quick_edit_visit_at_place: {
        Args: {
          _arrived: string
          _client: string
          _employee: string
          _expected: Json
          _left: string
          _property: string
          _reason: string
          _visit: string
        }
        Returns: Json
      }
      admin_set_tip_allocations: {
        Args: {
          _admin_note?: string
          _amount_cents: number[]
          _employee_ids: string[]
          _payment_id: string
        }
        Returns: number
      }
      archive_draft_invoices: {
        Args: { _cutoff: string; _expected_count?: number }
        Returns: Json
      }
      archive_historical_drafts: {
        Args: { _expected_count: number }
        Returns: Json
      }
      can_view_client_specs: { Args: { _client_id: string }; Returns: boolean }
      claim_employee_reminder: {
        Args: {
          _action: string
          _channel: string
          _job: string
          _key: string
          _stage: string
          _start: string
          _tenant: string
          _user: string
        }
        Returns: string
      }
      claim_open_shift: {
        Args: { _employee: string; _job: string }
        Returns: undefined
      }
      claim_photo_employee_reminder: {
        Args: { _actor?: string; _employee: string; _kind: string }
        Returns: string
      }
      claim_website_ack_retry: { Args: { p_lead: string }; Returns: Json }
      client_billing_contact: {
        Args: { _client: string }
        Returns: {
          billing_email: string
          billing_phone: string
        }[]
      }
      client_contact_info: {
        Args: { _ids?: string[] }
        Returns: {
          billing_address: string
          client_sop: string
          email: string
          id: string
          phone: string
        }[]
      }
      client_private_extras: {
        Args: { _client: string }
        Returns: {
          lead_source: string
          secondary_email: string
          secondary_phone: string
        }[]
      }
      confirm_job_sop: {
        Args: { _confirmed: boolean; _job: string }
        Returns: undefined
      }
      convert_website_lead: {
        Args: { p_client?: string; p_lead: string }
        Returns: string
      }
      correct_clock_record: {
        Args: {
          _description: string
          _end: string
          _id: string
          _job: string
          _start: string
        }
        Returns: undefined
      }
      current_tenant_id: { Args: Record<PropertyKey, never>; Returns: string }
      current_tenant_onboarding_completed: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      employee_clock_action: {
        Args: { _action: string; _description?: string }
        Returns: string
      }
      enqueue_notification: {
        Args: {
          _channel: Database["public"]["Enums"]["notification_channel"]
          _payload: Json
          _recipient_id: string
          _recipient_type: Database["public"]["Enums"]["notification_recipient_type"]
          _scheduled_for?: string
          _template_name: string
          _tenant: string
        }
        Returns: string
      }
      enqueue_unresolved_photo_alerts: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      ensure_my_job_checklist: { Args: { _job: string }; Returns: Json }
      ensure_practice_tenant: { Args: { _real: string }; Returns: string }
      finish_website_ack: {
        Args: { p_error?: string; p_lead: string; p_status: string }
        Returns: boolean
      }
      get_client_retention: {
        Args: Record<PropertyKey, never>
        Returns: {
          client_id: string
          first_service_date: string
          full_name: string
          is_recurring: boolean
          last_service_date: string
          lifetime_revenue_cents: number
          months_active_count: number
          total_jobs_count: number
        }[]
      }
      get_employee_productivity: {
        Args: { _from: string; _to: string }
        Returns: {
          avg_job_duration_minutes: number
          employee_id: string
          full_name: string
          jobs_completed_count: number
          revenue_attributed_cents: number
          total_hours_worked: number
        }[]
      }
      get_inventory_usage_detail: {
        Args: { _from: string; _to: string }
        Returns: {
          item_id: string
          item_name: string
          item_unit: string
          month: string
          total_cost_cents: number
          units_used: number
        }[]
      }
      get_my_billing_summary:
        | { Args: Record<PropertyKey, never>; Returns: Json }
        | { Args: { _environment?: string }; Returns: Json }
      get_my_subscription_gate: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      get_revenue_by_month: {
        Args: { _from: string; _to: string }
        Returns: {
          avg_invoice_cents: number
          by_service_type: Json
          invoice_count: number
          month: string
          total_revenue_cents: number
        }[]
      }
      get_sales_summary: {
        Args: { _from: string; _to: string }
        Returns: {
          day: string
          jobs_completed_count: number
          labor_cost_cents: number
          labor_hours: number
          labor_pct_of_sales: number
          sales_cents: number
        }[]
      }
      get_tenant_usage: { Args: { _tenant: string }; Returns: Json }
      has_client_mgmt_permission: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      has_employee_permission: { Args: { _flag: string }; Returns: boolean }
      has_financial_access: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      invoice_overview: {
        Args: { _paid_from: string; _paid_to: string }
        Returns: Json
      }
      invoicing_activation_date: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      is_owner: { Args: Record<PropertyKey, never>; Returns: boolean }
      is_owner_or_manager: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      is_practice_tenant: { Args: { _tenant: string }; Returns: boolean }
      is_super_admin: { Args: Record<PropertyKey, never>; Returns: boolean }
      job_checklist_locked: {
        Args: { _at?: string; _employee: string; _job: string }
        Returns: boolean
      }
      job_visible_to_staff: { Args: { _job: string }; Returns: boolean }
      link_practice_identity: {
        Args: { _practice: string; _real: string }
        Returns: string
      }
      log_platform_action: {
        Args: {
          _action: string
          _entity_id?: string
          _entity_type?: string
          _metadata?: Json
          _tenant?: string
        }
        Returns: string
      }
      mark_invoice_sent: {
        Args: {
          _due_date?: string
          _invoice: string
          _issue_date?: string
          _terms_days?: number
        }
        Returns: Json
      }
      my_phone_sharing: { Args: Record<PropertyKey, never>; Returns: Json }
      my_profile: { Args: Record<PropertyKey, never>; Returns: Json }
      next_invoice_number:
        | { Args: { _tenant: string }; Returns: string }
        | { Args: { _issue_date: string; _tenant: string }; Returns: string }
      portal_delete_push_subscription: {
        Args: { _endpoint: string }
        Returns: undefined
      }
      portal_email_is_client: { Args: { _email: string }; Returns: boolean }
      portal_get_data: { Args: Record<PropertyKey, never>; Returns: Json }
      portal_get_reminder_prefs: { Args: { _client_id: string }; Returns: Json }
      portal_request_service: {
        Args: {
          _client_id: string
          _notes: string
          _requested_date: string
          _service_type_id: string
        }
        Returns: string
      }
      portal_save_push_subscription: {
        Args: {
          _auth: string
          _endpoint: string
          _p256dh: string
          _user_agent: string
        }
        Returns: string
      }
      portal_send_message: {
        Args: { _body: string; _client_id: string }
        Returns: string
      }
      portal_upsert_reminder_prefs: {
        Args: {
          _channels: string[]
          _client_id: string
          _enabled: boolean
          _lead_minutes: number[]
        }
        Returns: Json
      }
      portal_verified_email: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      practice_mode_status: { Args: Record<PropertyKey, never>; Returns: Json }
      practice_seed: { Args: { _t: string }; Returns: undefined }
      practice_simulate_card_payment: {
        Args: { _invoice: string }
        Returns: Json
      }
      preview_invoicing_activation: { Args: { _date: string }; Returns: Json }
      preview_plan_change: { Args: { _target_tier: string }; Returns: Json }
      provision_job_checklist: {
        Args: { _employee: string; _job: string }
        Returns: undefined
      }
      publish_schedule: {
        Args: {
          _client_channel: string
          _from: string
          _notify: string
          _to: string
        }
        Returns: Json
      }
      purge_expired_gps: { Args: { _tenant: string }; Returns: number }
      recalc_invoice_totals: { Args: { _invoice: string }; Returns: undefined }
      recalc_job_hours: { Args: { _job: string }; Returns: undefined }
      receive_sms_once: {
        Args: {
          _body: string
          _from: string
          _media_count: number
          _sid: string
          _tenant: string
          _to: string
        }
        Returns: string
      }
      receive_website_lead: {
        Args: { p_data: Json; p_submission: string; p_tenant: string }
        Returns: string
      }
      receive_website_lead_with_ack: {
        Args: { p_data: Json; p_submission: string; p_tenant: string }
        Returns: Json
      }
      record_invoice_payment: {
        Args: {
          _amount_cents: number
          _invoice: string
          _method: string
          _note?: string
          _received: string
          _reference?: string
          _request_id?: string
          _tip_cents?: number
        }
        Returns: Json
      }
      record_job_arrival: {
        Args: { _job: string }
        Returns: {
          arrived_at: string
          created_at: string
          employee_id: string
          id: string
          job_id: string
          left_at: string | null
          tenant_id: string
          updated_at: string
        }
        SetofOptions: {
          from: "*"
          to: "job_visits"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      release_staff_to_open_shifts: {
        Args: { _employee: string }
        Returns: number
      }
      release_time_off_to_open_shifts: {
        Args: { _employee: string; _jobs: string[] }
        Returns: number
      }
      reply_time_off_question: {
        Args: { _id: string; _reply: string }
        Returns: string
      }
      report_client_account: { Args: { _client_id: string }; Returns: Json }
      report_client_balances: {
        Args: Record<PropertyKey, never>
        Returns: {
          avg_payment_days: number
          balance_cents: number
          client_id: string
          client_name: string
          email: string
          invoice_count: number
          invoiced_cents: number
          last_invoice_date: string
          last_paid_at: string
          late_balance_cents: number
          paid_cents: number
          phone: string
        }[]
      }
      report_client_communications: {
        Args: { _from: string; _to: string }
        Returns: {
          channel: string
          client_id: string
          client_name: string
          direction: string
          sent_on: string
          status: string
          subject: string
        }[]
      }
      report_client_directory: {
        Args: Record<PropertyKey, never>
        Returns: {
          billing_address: string
          client_id: string
          client_name: string
          created_at: string
          email: string
          first_name: string
          has_sop: boolean
          is_active: boolean
          is_airbnb_host: boolean
          jobs_count: number
          last_job_at: string
          last_name: string
          lifetime_revenue_cents: number
          phone: string
          properties: Json
          service_address: string
        }[]
      }
      report_invoices: {
        Args: { _from: string; _to: string }
        Returns: {
          billing_address: string
          client_email: string
          client_id: string
          client_name: string
          client_phone: string
          due_date: string
          id: string
          issue_date: string
          job_id: string
          number: string
          paid_at: string
          paid_cents: number
          sent_at: string
          status: string
          subtotal_cents: number
          total_cents: number
        }[]
      }
      report_timesheets: {
        Args: { _from: string; _to: string }
        Returns: {
          ended_at: string
          entry_id: string
          full_name: string
          hours: number
          job_id: string
          job_label: string
          note: string
          started_at: string
          user_id: string
          work_date: string
        }[]
      }
      report_transactions: {
        Args: { _from: string; _to: string }
        Returns: {
          amount_cents: number
          client_id: string
          client_name: string
          invoice_id: string
          invoice_number: string
          job_id: string
          kind: string
          method: string
          occurred_on: string
          status: string
        }[]
      }
      reset_practice_data: { Args: Record<PropertyKey, never>; Returns: Json }
      restore_archived_invoices: { Args: { _ids?: string[] }; Returns: number }
      resync_employee_appointment_reminders: {
        Args: { _user_ids: string[] }
        Returns: number
      }
      save_job_inventory: {
        Args: { _item: string; _job: string; _level: string; _quantity: number }
        Returns: undefined
      }
      save_website_ack_settings: {
        Args: { p_confirmed?: boolean; p_details?: Json; p_enabled?: boolean }
        Returns: boolean
      }
      set_cleaner_hours: {
        Args: { _employee: string; _end: string; _job: string; _start: string }
        Returns: Json
      }
      set_invoicing_activation_date: { Args: { _date: string }; Returns: Json }
      set_my_checklist_item: {
        Args: { _at?: string; _completed: boolean; _item: string }
        Returns: Json
      }
      set_my_phone_sharing: {
        Args: { _phone?: string; _share: boolean }
        Returns: Json
      }
      set_outgoing_mms_enabled: {
        Args: { p_campaign_confirmed?: boolean; p_enabled: boolean }
        Returns: boolean
      }
      staff_directory: {
        Args: Record<PropertyKey, never>
        Returns: {
          avatar_url: string
          email: string
          full_name: string
          hourly_rate_cents: number
          id: string
          is_active: boolean
          phone: string
          tenant_id: string
        }[]
      }
      stuck_job_photo_uploads: {
        Args: { p_after: string; p_before: string }
        Returns: {
          created_at: string
          name: string
        }[]
      }
      sync_photo_upload_alerts: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      sync_practice_permissions: {
        Args: { _practice: string; _real: string }
        Returns: undefined
      }
      system_auto_clock_out: {
        Args: { _day_end: string; _day_start: string; _tenant: string }
        Returns: Json
      }
      timesheet_paid_segments: {
        Args: { _apply?: boolean; _from: string; _to: string }
        Returns: {
          category: string
          correction_id: string
          ended_at: string
          job_id: string
          origin: string
          original_end: string
          original_start: string
          source: string
          source_id: string
          started_at: string
          user_id: string
        }[]
      }
      uninvoiced_completed_jobs: {
        Args: Record<PropertyKey, never>
        Returns: {
          client_id: string
          client_name: string
          job_id: string
          price_cents: number
          property_label: string
          scheduled_start: string
          service_name: string
        }[]
      }
      website_ack_payload: { Args: { p_lead: string }; Returns: Json }
      website_lead_matches: {
        Args: { p_lead: string }
        Returns: {
          id: string
          matched_email: boolean
          matched_phone: boolean
          name: string
        }[]
      }
    }
    Enums: {
      app_role: "owner" | "employee" | "super_admin" | "manager"
      email_trigger_event:
        | "booking_confirmation"
        | "appointment_reminder"
        | "invoice_sent"
        | "invoice_overdue"
        | "job_completed_thankyou"
        | "review_request"
      integration_provider:
        | "quickbooks"
        | "stripe"
        | "venmo"
        | "godaddy"
        | "turno"
      invoice_status:
        | "draft"
        | "sent"
        | "paid"
        | "void"
        | "overdue"
        | "cancelled"
      job_status: "scheduled" | "in_progress" | "completed" | "canceled"
      lead_status:
        | "new"
        | "contacted"
        | "qualified"
        | "won"
        | "lost"
        | "estimate_sent"
        | "follow_up_needed"
        | "archived"
      notification_channel: "sms" | "email" | "push"
      notification_recipient_type: "client" | "employee" | "owner"
      notification_status: "pending" | "sent" | "failed"
      payment_provider: "venmo" | "card" | "ach" | "manual"
      payment_status: "pending" | "succeeded" | "failed" | "refunded"
      photo_type: "before" | "after" | "other" | "damage"
      service_kind:
        | "airbnb_turnover"
        | "move_in"
        | "move_out"
        | "residential"
        | "apartment_move_in"
        | "apartment_move_out"
        | "commercial"
        | "residential_deep"
        | "post_construction"
        | "window_cleaning"
        | "carpet_cleaning"
        | "custom"
      supply_request_status: "pending" | "fulfilled" | "denied"
      supply_request_urgency: "low" | "normal" | "high"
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
    Enums: {
      app_role: ["owner", "employee", "super_admin", "manager"],
      email_trigger_event: [
        "booking_confirmation",
        "appointment_reminder",
        "invoice_sent",
        "invoice_overdue",
        "job_completed_thankyou",
        "review_request",
      ],
      integration_provider: [
        "quickbooks",
        "stripe",
        "venmo",
        "godaddy",
        "turno",
      ],
      invoice_status: ["draft", "sent", "paid", "void", "overdue", "cancelled"],
      job_status: ["scheduled", "in_progress", "completed", "canceled"],
      lead_status: [
        "new",
        "contacted",
        "qualified",
        "won",
        "lost",
        "estimate_sent",
        "follow_up_needed",
        "archived",
      ],
      notification_channel: ["sms", "email", "push"],
      notification_recipient_type: ["client", "employee", "owner"],
      notification_status: ["pending", "sent", "failed"],
      payment_provider: ["venmo", "card", "ach", "manual"],
      payment_status: ["pending", "succeeded", "failed", "refunded"],
      photo_type: ["before", "after", "other", "damage"],
      service_kind: [
        "airbnb_turnover",
        "move_in",
        "move_out",
        "residential",
        "apartment_move_in",
        "apartment_move_out",
        "commercial",
        "residential_deep",
        "post_construction",
        "window_cleaning",
        "carpet_cleaning",
        "custom",
      ],
      supply_request_status: ["pending", "fulfilled", "denied"],
      supply_request_urgency: ["low", "normal", "high"],
    },
  },
} as const
