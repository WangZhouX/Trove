-- 在现有款式表保存上传的图片字节。 / Store uploaded image bytes in the existing blind-box variant table.
-- 手工建库和 Flyway 都能执行，已存在字段时核对其约束。 / Supports manual and Flyway use, validating previously installed objects.
DO $trove_variant_images$
DECLARE
    project_schema name := current_schema();
    variant_table regclass := to_regclass(format('%I.blind_box_variant', project_schema));
    image_column record;
    size_constraint record;
BEGIN
    -- 先确认调用者选择了已应用盲盒建表的项目模式。 / Require a project schema with the existing blind-box variant table.
    IF variant_table IS NULL OR NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_class
        WHERE oid = variant_table AND relkind = 'r' AND relpersistence = 'p' AND NOT relispartition
    ) THEN
        RAISE EXCEPTION '缺少盲盒款式表 / Blind-box variant table is missing'
            USING HINT = 'Apply the V3 blind-box schema in the current schema before V4.';
    END IF;

    -- 串行核对和修改同一表，避免并发手工执行造成重复增加。 / Serialize inspection and DDL so concurrent runs cannot both add an object.
    EXECUTE format('LOCK TABLE %I.blind_box_variant IN ACCESS EXCLUSIVE MODE', project_schema);

    EXECUTE format('ALTER TABLE %I.blind_box_variant ADD COLUMN IF NOT EXISTS image_bytes pg_catalog.bytea', project_schema);
    SELECT a.attnum, a.atttypid, a.atttypmod, a.attnotnull, a.atthasdef, a.attidentity, a.attgenerated
        INTO STRICT image_column
    FROM pg_catalog.pg_attribute AS a
    WHERE a.attrelid = variant_table AND a.attname = 'image_bytes' AND a.attnum > 0 AND NOT a.attisdropped;

    -- 空值表示没有上传图片，默认值与生成列会破坏该语义。 / Null means no upload, so defaults and generated columns are incompatible.
    IF image_column.atttypid <> 'pg_catalog.bytea'::regtype OR image_column.atttypmod <> -1
        OR image_column.attnotnull OR image_column.atthasdef
        OR image_column.attidentity <> '' OR image_column.attgenerated <> '' THEN
        RAISE EXCEPTION '盲盒图片字段不兼容 / Blind-box image column is incompatible'
            USING DETAIL = 'blind_box_variant.image_bytes must be nullable BYTEA with no default or generated value.';
    END IF;

    SELECT c.contype, c.convalidated, c.connoinherit, c.conkey,
        pg_catalog.pg_get_expr(c.conbin, c.conrelid) AS expression
        INTO size_constraint
    FROM pg_catalog.pg_constraint AS c
    WHERE c.conrelid = variant_table AND c.conname = 'ck_blind_box_variant_image_bytes';

    -- PostgreSQL CHECK 允许空值，对非空内容限制为 1 到 524288 字节。 / PostgreSQL CHECK accepts null and limits present content to 1 through 524288 bytes.
    IF NOT FOUND THEN
        EXECUTE format(
            'ALTER TABLE %I.blind_box_variant ADD CONSTRAINT ck_blind_box_variant_image_bytes '
            'CHECK (pg_catalog.octet_length(image_bytes) >= 1 AND pg_catalog.octet_length(image_bytes) <= 524288)',
            project_schema
        );
    ELSIF size_constraint.contype <> 'c' OR NOT size_constraint.convalidated OR size_constraint.connoinherit
        OR size_constraint.conkey IS DISTINCT FROM ARRAY[image_column.attnum]::smallint[]
        OR replace(size_constraint.expression, 'pg_catalog.', '') IS DISTINCT FROM
            '((octet_length(image_bytes) >= 1) AND (octet_length(image_bytes) <= 524288))' THEN
        RAISE EXCEPTION '盲盒图片大小约束不兼容 / Blind-box image size constraint is incompatible'
            USING DETAIL = 'ck_blind_box_variant_image_bytes must be a validated check on the 512 KiB image size.';
    END IF;

    EXECUTE format('COMMENT ON TABLE %I.blind_box_variant IS %L', project_schema,
        '同一盲盒批次的款式、展示图片、稀有度和发布时冻结的数量。 / Prize variants, display images, rarity tiers, and counts frozen at release.');
    EXECUTE format('COMMENT ON COLUMN %I.blind_box_variant.public_image_uri IS %L', project_schema,
        '款式图片访问地址，未配置时为空。隐藏款的公开视图隐藏该地址。 / Variant image access URI, null when unset and withheld from the public view for secret variants.');
    EXECUTE format('COMMENT ON COLUMN %I.blind_box_variant.image_bytes IS %L', project_schema,
        '库管员上传的 WebP 字节，大小 1 到 524288 字节。空值表示未上传。 / Operator-uploaded WebP bytes, 1 through 524288 bytes, or null when not uploaded.');
    EXECUTE format('COMMENT ON CONSTRAINT ck_blind_box_variant_image_bytes ON %I.blind_box_variant IS %L', project_schema,
        '上传内容为非空图片，每张最多 512 KiB。 / Uploaded images must be non-empty and no larger than 512 KiB each.');
END;
$trove_variant_images$;
