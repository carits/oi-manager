UPDATE "Problem"
SET "difficultyLegacy" = NULL,
    "difficulty" = CASE
      WHEN "difficultyStatus" = 'CONFIRMED' AND "difficulty" ~ '^D([0-9]|1[0-4])$' THEN "difficulty"
      ELSE NULL
    END,
    "difficultyExternalRatings" = CASE
      WHEN "difficultyStatus" = 'CONFIRMED' AND "difficulty" ~ '^D([0-9]|1[0-4])$' THEN "difficultyExternalRatings"
      ELSE NULL
    END
WHERE "difficultyLegacy" IS NOT NULL
   OR "difficultyStatus" <> 'CONFIRMED'
   OR "difficulty" IS NULL
   OR "difficulty" !~ '^D([0-9]|1[0-4])$';
