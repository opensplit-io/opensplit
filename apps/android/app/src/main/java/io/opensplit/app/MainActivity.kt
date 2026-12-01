package io.opensplit.app

import android.app.Application
import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import io.opensplit.app.core.Api
import io.opensplit.app.core.AppState
import io.opensplit.app.core.TokenStore
import io.opensplit.app.ui.OpenSplitTheme
import io.opensplit.app.ui.Root

class OpenSplitApp : Application() {
    /** One app state for the process, so rotating or reopening the window keeps it. */
    val state: AppState by lazy { AppState(this) }

    override fun onCreate() {
        super.onCreate()
        TokenStore.init(this)
        Api.init(this)
    }
}

class MainActivity : ComponentActivity() {
    private val app: AppState get() = (application as OpenSplitApp).state

    override fun onCreate(savedInstanceState: Bundle?) {
        val splash = installSplashScreen()
        super.onCreate(savedInstanceState)
        splash.setKeepOnScreenCondition { app.phase == AppState.Phase.LOADING }
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.dark(android.graphics.Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.dark(android.graphics.Color.TRANSPARENT),
        )
        if (savedInstanceState == null) {
            app.start()
            intent?.data?.let { app.handle(it) }
        }
        setContent {
            OpenSplitTheme {
                BackHandler(enabled = app.sheet != null || app.stack(app.selectedTab).isNotEmpty() || app.selectedTab != io.opensplit.app.core.Tab.HOME) {
                    app.back()
                }
                Root(app)
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        intent.data?.let { app.handle(it) }
    }
}
