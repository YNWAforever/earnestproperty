-- The company WhatsApp number used to be one environment value. Each additional phone card is
-- its own Woztell channel with its own webhook secret, so the channel list has to live in the
-- database: the webhook, the tracked-link redirect and the admin link wizard all read it.
--
-- `is_primary` is the legacy company channel (website CTAs and the env fallback). `is_link_default`
-- is the channel the link wizard preselects -- one of the new numbers, not the company line.
CREATE TABLE whatsapp_channels (
  channel_id text PRIMARY KEY CHECK (channel_id ~ '^[A-Za-z0-9_-]{6,64}$'),
  app_id text NOT NULL CHECK (app_id ~ '^[A-Za-z0-9_-]{6,64}$'),
  label text NOT NULL CHECK (length(btrim(label)) BETWEEN 1 AND 120),
  -- wa.me target digits. NULL falls back to the deployed company phone for the primary channel.
  wa_phone text CHECK (wa_phone IS NULL OR wa_phone ~ '^[1-9][0-9]{7,14}$'),
  manager_staff_id uuid REFERENCES staff_users(id) ON DELETE SET NULL,
  enabled boolean NOT NULL DEFAULT true,
  is_primary boolean NOT NULL DEFAULT false,
  is_link_default boolean NOT NULL DEFAULT false,
  -- Whether the customer-service automation (greeting and service policy) runs on this channel.
  service_automation boolean NOT NULL DEFAULT false,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX whatsapp_channels_one_primary
  ON whatsapp_channels(is_primary) WHERE is_primary;
CREATE UNIQUE INDEX whatsapp_channels_one_link_default
  ON whatsapp_channels(is_link_default) WHERE is_link_default;
-- Two live channels must never share a wa.me number, or a click lands on the wrong inbox.
CREATE UNIQUE INDEX whatsapp_channels_phone
  ON whatsapp_channels(wa_phone) WHERE wa_phone IS NOT NULL;

INSERT INTO whatsapp_channels
  (channel_id,app_id,label,is_primary,is_link_default,service_automation,sort_order)
VALUES
  ('6ad6c56645bc37e79936664a','6927eb27008d048e6586627e','Earnest Property',true,false,true,0),
  ('6b10d8512cb53eee3832a2e5','6927eb27008d048e6586627e','Earnest Property 1',false,true,false,1),
  ('6b10dbd1c0089eb1824a5ae0','6927eb27008d048e6586627e','Earnest Property 2',false,false,false,2),
  ('6b10dd9c9949586e791a81f4','6927eb27008d048e6586627e','Earnest Property 3',false,false,false,3)
ON CONFLICT (channel_id) DO NOTHING;

-- Phone cards: EP1 = Sam, EP2 = Terence, EP3 = Tommy. Staff ids are resolved by the operator's
-- staff record; a later rename never breaks the routing because the channel id is the key.
UPDATE whatsapp_channels SET wa_phone='85269907544',manager_staff_id=(SELECT id FROM staff_users WHERE id='48e258b4-6b1f-4f65-b5e8-2f10a34806ba'::uuid)
 WHERE channel_id='6b10d8512cb53eee3832a2e5'
   AND NOT EXISTS(SELECT 1 FROM whatsapp_channels WHERE wa_phone='85269907544' AND channel_id<>'6b10d8512cb53eee3832a2e5');
UPDATE whatsapp_channels SET wa_phone='85269943302',manager_staff_id=(SELECT id FROM staff_users WHERE id='fb4dfa8f-a892-458b-a4f9-7caf48a4a0a2'::uuid)
 WHERE channel_id='6b10dbd1c0089eb1824a5ae0'
   AND NOT EXISTS(SELECT 1 FROM whatsapp_channels WHERE wa_phone='85269943302' AND channel_id<>'6b10dbd1c0089eb1824a5ae0');
UPDATE whatsapp_channels SET wa_phone='85269984947',manager_staff_id=(SELECT id FROM staff_users WHERE id='81206a23-777c-45c0-a2c5-7b53757206ca'::uuid)
 WHERE channel_id='6b10dd9c9949586e791a81f4'
   AND NOT EXISTS(SELECT 1 FROM whatsapp_channels WHERE wa_phone='85269984947' AND channel_id<>'6b10dd9c9949586e791a81f4');

-- The greeting copy is per (app, channel). New cards acknowledge with the same body the company
-- line uses, from their own sender number; the per-channel service_automation flag and the
-- activation gate decide whether the automation actually runs.
INSERT INTO whatsapp_customer_greetings(app_id,channel_id,sender_phone,body,enabled_since)
SELECT c.app_id,c.channel_id,c.wa_phone,g.body,now()
FROM whatsapp_channels c
JOIN whatsapp_customer_greetings g ON g.app_id=c.app_id AND g.channel_id='6ad6c56645bc37e79936664a'
WHERE c.channel_id IN (
    '6b10d8512cb53eee3832a2e5','6b10dbd1c0089eb1824a5ae0','6b10dd9c9949586e791a81f4')
  AND c.wa_phone IS NOT NULL
ON CONFLICT(app_id,channel_id) DO NOTHING;

-- Property.hk is a first-class placement source now that those listings carry tracked links.
ALTER TABLE whatsapp_tracking_link_versions
  DROP CONSTRAINT whatsapp_tracking_link_versions_placement_source_check;
ALTER TABLE whatsapp_tracking_link_versions
  ADD CONSTRAINT whatsapp_tracking_link_versions_placement_source_check
  CHECK (placement_source IN ('website','28hse','propertyhk','youtube','other'));
