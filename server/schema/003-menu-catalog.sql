BEGIN;

CREATE TABLE public.menu_categories (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 100),
  sort_order integer NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
  is_available boolean NOT NULL DEFAULT true
);

CREATE TABLE public.menu_items (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  category_id integer NOT NULL REFERENCES public.menu_categories(id) ON DELETE RESTRICT,
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 100),
  description text NOT NULL CHECK (char_length(btrim(description)) BETWEEN 1 AND 1000),
  image_url text,
  price_cents integer NOT NULL CHECK (price_cents >= 0),
  is_available boolean NOT NULL DEFAULT true
);

CREATE INDEX menu_items_category_id_idx ON public.menu_items(category_id);

CREATE TABLE public.menu_option_groups (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  menu_item_id integer NOT NULL REFERENCES public.menu_items(id) ON DELETE RESTRICT,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 100),
  kind text NOT NULL CHECK (kind IN ('side', 'drink', 'extra', 'removal')),
  min_selections integer NOT NULL DEFAULT 0 CHECK (min_selections >= 0),
  max_selections integer NOT NULL CHECK (max_selections > 0),
  sort_order integer NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
  is_available boolean NOT NULL DEFAULT true,
  UNIQUE (menu_item_id, name),
  UNIQUE (id, kind),
  CHECK (min_selections <= max_selections)
);

CREATE TABLE public.menu_options (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  option_group_id integer NOT NULL,
  group_kind text NOT NULL,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 100),
  price_delta_cents integer NOT NULL DEFAULT 0 CHECK (price_delta_cents >= 0),
  sort_order integer NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
  is_available boolean NOT NULL DEFAULT true,
  UNIQUE (option_group_id, name),
  CONSTRAINT menu_options_group_fk FOREIGN KEY (option_group_id, group_kind)
    REFERENCES public.menu_option_groups (id, kind)
    ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT menu_options_removal_price_check CHECK (group_kind <> 'removal' OR price_delta_cents = 0)
);

COMMIT;
