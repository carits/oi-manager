-- Export is a durable test-data operation.  It shares the existing operation
-- state machine so an interrupted download never masquerades as a complete
-- package and can be reconciled without touching the active dataset.
ALTER TYPE "TestdataOperationKind" ADD VALUE IF NOT EXISTS 'EXPORT';
