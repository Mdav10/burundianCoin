-- Allow float_purchase in fees check constraint
ALTER TABLE fees DROP CONSTRAINT IF EXISTS fees_service_type_check;
ALTER TABLE fees ADD CONSTRAINT fees_service_type_check
  CHECK (service_type IN ('deposit','withdraw','transfer_agent','transfer_customer','payment','float_purchase'));
