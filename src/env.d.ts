interface Env {
	/** Worker secret, catalog.read only. Optional so cold starts do not block feedback. */
	PRINTIFY_CATALOG_TOKEN?: string;
}
