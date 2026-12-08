fn main() {
    // Declaring the app's commands makes each one an explicit permission
    // (allow-<command>) that capabilities/main.json must grant.
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(vault_app_commands())),
    )
    .expect("tauri build script");
}

fn vault_app_commands() -> &'static [&'static str] {
    &[
        "pick_vault",
        "pick_create",
        "pick_file",
        "pick_save",
        "recent_list",
        "recent_open",
        "recent_forget",
        "take_open_request",
        "fs_exists",
        "fs_open",
        "fs_read",
        "fs_write",
        "fs_sync",
        "fs_close",
        "fs_rename",
        "fs_remove",
        "staging_create",
        "ext_create",
        "ext_launch",
        "ext_wipe",
        "vault_share",
        "bio_available",
        "bio_enabled",
        "bio_store",
        "bio_load",
        "bio_remove",
        "system_ui",
        "clip_copy",
        "clip_clear",
    ]
}
