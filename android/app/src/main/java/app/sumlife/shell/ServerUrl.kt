package app.sumlife.shell

import java.net.URI

/** Normalises the server address typed on the setup page. Pure, unit tested. */
object ServerUrl {
    /**
     * "sumlife.example.de" → "https://sumlife.example.de"; keeps an explicit http(s) scheme and
     * port, drops paths, queries and trailing slashes. Returns null for anything that is not a
     * plain http(s) origin.
     */
    fun normalize(input: String): String? {
        val trimmed = input.trim()
        if (trimmed.isEmpty() || trimmed.any { it.isWhitespace() }) return null
        val withScheme = if (Regex("^[a-zA-Z][a-zA-Z0-9+.-]*://").containsMatchIn(trimmed)) trimmed else "https://$trimmed"
        val uri = try { URI(withScheme) } catch (e: Exception) { return null }
        val scheme = uri.scheme?.lowercase() ?: return null
        if (scheme != "http" && scheme != "https") return null
        val host = uri.host?.lowercase() ?: return null
        if (host.isEmpty() || uri.userInfo != null) return null
        val port = if (uri.port == -1) "" else ":${uri.port}"
        return "$scheme://$host$port"
    }
}
