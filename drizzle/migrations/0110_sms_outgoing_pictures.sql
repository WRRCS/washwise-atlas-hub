ALTER TABLE public.sms_messages ADD COLUMN send_key uuid, ADD COLUMN error_message text, ADD COLUMN attempt_at timestamptz;
CREATE UNIQUE INDEX sms_messages_send_key_uidx ON public.sms_messages (tenant_id, send_key) WHERE send_key IS NOT NULL;
ALTER TABLE public.sms_messages ADD CONSTRAINT sms_messages_tenant_id_id_key UNIQUE (tenant_id, id);

CREATE TABLE public.sms_outgoing_attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  message_id uuid NOT NULL,
  media_index integer NOT NULL CHECK (media_index >= 0 AND media_index <= 9),
  content_type text NOT NULL CHECK (content_type = 'image/jpeg'),
  storage_path text NOT NULL,
  byte_size integer NOT NULL CHECK (byte_size > 0 AND byte_size <= 1048576),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (message_id, media_index),
  FOREIGN KEY (tenant_id, message_id) REFERENCES public.sms_messages (tenant_id, id) ON DELETE CASCADE,
  CHECK (storage_path LIKE tenant_id::text || '/out/%')
);
CREATE INDEX sms_outgoing_attachments_message_idx ON public.sms_outgoing_attachments (tenant_id, message_id);
CREATE INDEX sms_outgoing_attachments_path_idx ON public.sms_outgoing_attachments (storage_path);
GRANT SELECT ON public.sms_outgoing_attachments TO authenticated;
GRANT ALL ON public.sms_outgoing_attachments TO service_role;
ALTER TABLE public.sms_outgoing_attachments ENABLE ROW LEVEL SECURITY;
CREATE POLICY sms_outgoing_attachments_read ON public.sms_outgoing_attachments FOR SELECT TO authenticated
  USING (tenant_id = public.current_tenant_id() AND public.is_owner_or_manager());
CREATE POLICY sms_outgoing_media_read ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'sms-attachments'
    AND (storage.foldername(name))[1] = (public.current_tenant_id())::text
    AND public.is_owner_or_manager()
    AND EXISTS (SELECT 1 FROM public.sms_outgoing_attachments a WHERE a.storage_path = objects.name AND a.tenant_id = public.current_tenant_id()));