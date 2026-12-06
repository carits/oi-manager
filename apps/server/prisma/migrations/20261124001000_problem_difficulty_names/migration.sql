UPDATE "ProblemDifficultyStandard" AS standard
SET "definitionSnapshot" = (
  SELECT jsonb_agg(
    CASE item->>'code'
      WHEN 'D0' THEN jsonb_set(jsonb_set(jsonb_set(item, '{name}', '"基础"'::jsonb), '{definition}', '"输入输出、变量、数据类型、简单表达式"'::jsonb), '{boundary}', '"需要条件判断、循环或多步推理的题不应归入此级"'::jsonb)
      WHEN 'D2' THEN jsonb_set(jsonb_set(jsonb_set(item, '{name}', '"入门+"'::jsonb), '{definition}', '"循环、累加、计数、简单模拟"'::jsonb), '{boundary}', '"仍以基础逻辑和直接模拟为主，不涉及复杂建模"'::jsonb)
      WHEN 'D12' THEN jsonb_set(item, '{name}', '"高阶−"'::jsonb)
      WHEN 'D13' THEN jsonb_set(item, '{name}', '"高阶"'::jsonb)
      WHEN 'D14' THEN jsonb_set(item, '{name}', '"高阶+"'::jsonb)
      ELSE item
    END
    ORDER BY (item->>'code')::text
  )
  FROM jsonb_array_elements(standard."definitionSnapshot") AS elements(item)
)
WHERE standard."version" = '1.0';
