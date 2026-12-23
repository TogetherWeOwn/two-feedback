-- Whether the first picture of a version is a real photo of the product. Only two of those can be a pair.
ALTER TABLE versions ADD COLUMN is_product_photo INTEGER NOT NULL DEFAULT 0;
