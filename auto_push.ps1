while ($true) {
    # Check if there are any changes
    $changes = git status --porcelain
    
    if ($changes) {
        Write-Host "Changes detected! Auto-syncing to GitHub..." -ForegroundColor Cyan
        
        # Add all changed files
        git add .
        
        # Get the current timestamp for the commit message
        $timestamp = Get-Date -Format "yyyy-MM-dd HH:mm:ss"
        git commit -m "Auto-sync: $timestamp"
        
        # Push to the main branch
        git push origin main
        
        Write-Host "Sync complete! Watching for new changes..." -ForegroundColor Green
    }
    
    # Wait for 10 seconds before checking again
    Start-Sleep -Seconds 10
}
