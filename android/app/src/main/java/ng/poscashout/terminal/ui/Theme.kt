package ng.poscashout.terminal.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

val Brand = Color(0xFF0F6E4F)
val Danger = Color(0xFFC62828)
val Warn = Color(0xFF9A6400)
val Ok = Color(0xFF0F7A2F)

@Composable
fun TerminalTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = lightColorScheme(
            primary = Brand,
            onPrimary = Color.White,
            secondary = Color(0xFF257DE0),
            background = Color(0xFFF6F7F9),
            surface = Color.White,
            error = Danger,
        ),
        content = content,
    )
}
