# Security Policy

## Reporting a Vulnerability

If you discover a security vulnerability, please email [your-email@example.com] instead of using the issue tracker.

## Environment Variables

This application requires sensitive API keys. **Never commit your `.env` file to git.**

Required environment variables:
- `NEXT_PUBLIC_LAYERCODE_AGENT_ID` - Your Layercode agent ID (public, safe to expose)
- `LAYERCODE_API_KEY` - Layercode API key (private, server-side only)
- `LAYERCODE_WEBHOOK_SECRET` - Webhook signature verification secret (private)
- `OPENAI_API_KEY` - OpenAI API key (private, server-side only)

See `.env.example` for a template.

## Best Practices

1. **Never hardcode API keys** in source code
2. **Use environment variables** for all secrets
3. **Verify webhook signatures** to ensure requests are from Layercode
4. **Rotate keys regularly** if you suspect exposure
5. **Use different keys** for development and production

## API Key Rotation

If you accidentally expose API keys:

### OpenAI
1. Go to https://platform.openai.com/api-keys
2. Delete the compromised key
3. Generate a new key
4. Update your `.env` file

### Layercode
1. Go to https://dash.layercode.com
2. Navigate to Settings → API Keys
3. Revoke the exposed key
4. Generate a new one
5. Update your `.env` file

## Webhook Security

All webhook requests from Layercode are signed with HMAC-SHA256. The application verifies signatures using `LAYERCODE_WEBHOOK_SECRET` before processing requests.

This prevents unauthorized webhook calls from spoofed sources.
