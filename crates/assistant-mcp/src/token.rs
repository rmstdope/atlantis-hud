//! The token an assistant presents to the relay, kept in the application data directory so the
//! command that connects Claude Code stays the same from one launch to the next.

use std::io::Write;
use std::path::Path;

const TOKEN_FILE: &str = "assistant-token";

/// The token kept in `dir`, created on first use.
pub fn token_in(dir: &Path) -> Result<String, String> {
    let path = dir.join(TOKEN_FILE);
    if let Ok(existing) = std::fs::read_to_string(&path) {
        let existing = existing.trim();
        if !existing.is_empty() {
            keep_private(&path).map_err(|error| error.to_string())?;
            return Ok(existing.to_string());
        }
    }
    let token = uuid::Uuid::new_v4().simple().to_string();
    std::fs::create_dir_all(dir).map_err(|error| error.to_string())?;
    let mut file = create_private(&path).map_err(|error| error.to_string())?;
    // Creating sets the mode of a new file only, and an empty one may already be here.
    keep_private(&path).map_err(|error| error.to_string())?;
    file.write_all(token.as_bytes())
        .map_err(|error| error.to_string())?;
    Ok(token)
}

/// Private from the moment it exists, so nobody else can open it and wait for the token to arrive.
#[cfg(unix)]
fn create_private(path: &Path) -> std::io::Result<std::fs::File> {
    use std::os::unix::fs::OpenOptionsExt;
    std::fs::OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(true)
        .mode(0o600)
        .open(path)
}

#[cfg(not(unix))]
fn create_private(path: &Path) -> std::io::Result<std::fs::File> {
    std::fs::File::create(path)
}

/// The token is what stops another account on this machine writing the player's orders.
#[cfg(unix)]
fn keep_private(path: &Path) -> std::io::Result<()> {
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600))
}

/// Windows has no mode bits; the application data directory is already per-user there.
#[cfg(not(unix))]
fn keep_private(_path: &Path) -> std::io::Result<()> {
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_one_token_across_launches() {
        let dir = std::env::temp_dir().join(format!("assistant-token-{}", uuid::Uuid::new_v4()));

        let first = token_in(&dir).expect("a token");
        let second = token_in(&dir).expect("the same token");

        assert_eq!(first.len(), 32);
        assert_eq!(first, second);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[cfg(unix)]
    fn mode_of(path: &Path) -> u32 {
        use std::os::unix::fs::PermissionsExt;
        std::fs::metadata(path)
            .expect("the token file")
            .permissions()
            .mode()
            & 0o777
    }

    #[cfg(unix)]
    #[test]
    fn a_new_token_is_readable_only_by_its_owner() {
        let dir = std::env::temp_dir().join(format!("assistant-token-{}", uuid::Uuid::new_v4()));

        token_in(&dir).expect("a token");

        assert_eq!(mode_of(&dir.join(TOKEN_FILE)), 0o600);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[cfg(unix)]
    #[test]
    fn a_token_an_earlier_build_left_readable_is_made_private_and_kept() {
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(format!("assistant-token-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).expect("the directory");
        let path = dir.join(TOKEN_FILE);
        std::fs::write(&path, "an-earlier-token").expect("the old token");
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o644))
            .expect("the old mode");

        assert_eq!(token_in(&dir).expect("the token"), "an-earlier-token");

        assert_eq!(mode_of(&path), 0o600);
        let _ = std::fs::remove_dir_all(dir);
    }
}
