param(
  [string]$Url = 'http://127.0.0.1:5173/',
  [int]$TimeoutSeconds = 60
)

$deadline = (Get-Date).AddSeconds($TimeoutSeconds)
while ((Get-Date) -lt $deadline) {
  try {
    $response = Invoke-WebRequest -UseBasicParsing -Uri $Url -TimeoutSec 2
    if ($response.StatusCode -eq 200) {
      exit 0
    }
  } catch {
  }
  Start-Sleep -Seconds 1
}

exit 1
