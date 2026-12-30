use std::path::Path;

use objc2_foundation::{NSNumber, NSString, NSURLIsExcludedFromBackupKey, NSURL};

/// Keep the data folder out of the iCloud and computer backups. A copy restored on another iPhone
/// would have the same identity, and the two would not see each other.
pub fn exclude_from_backup(folder: &Path) -> Result<(), String> {
    let url =
        NSURL::fileURLWithPath_isDirectory(&NSString::from_str(&folder.to_string_lossy()), true);
    // SAFETY: this key takes a boolean number.
    unsafe {
        url.setResourceValue_forKey_error(
            Some(&NSNumber::new_bool(true)),
            NSURLIsExcludedFromBackupKey,
        )
    }
    .map_err(|error| error.localizedDescription().to_string())
}
