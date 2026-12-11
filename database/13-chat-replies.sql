-- Team chat: reply to a previous note. Stores who/what was replied to so the quote still shows if the original is deleted.
ALTER TABLE public.chat_messages ADD COLUMN IF NOT EXISTS reply_to jsonb;  -- { id, user_name, snippet }
