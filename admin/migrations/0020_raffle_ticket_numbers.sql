ALTER TABLE raffle_entries ADD COLUMN ticket_number INTEGER;
WITH tickets AS (
 SELECT id,ROW_NUMBER() OVER (PARTITION BY campaign_id ORDER BY created_at,id) AS number
 FROM raffle_entries
)
UPDATE raffle_entries SET ticket_number=(SELECT number FROM tickets WHERE tickets.id=raffle_entries.id);
CREATE UNIQUE INDEX raffle_ticket_number ON raffle_entries(campaign_id,ticket_number);
CREATE TRIGGER raffle_number_entry AFTER INSERT ON raffle_entries WHEN NEW.ticket_number IS NULL BEGIN
 UPDATE raffle_entries SET ticket_number=(
  SELECT COALESCE(MAX(ticket_number),0)+1 FROM raffle_entries WHERE campaign_id=NEW.campaign_id
 ) WHERE id=NEW.id;
END;
