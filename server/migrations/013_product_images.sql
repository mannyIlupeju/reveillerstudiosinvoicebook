-- One picture per drop product (a mockup or sample photo), stored like receipts and stock photos.
ALTER TABLE drop_products
  ADD COLUMN image      bytea,
  ADD COLUMN image_type text,
  ADD COLUMN image_at   timestamptz;
