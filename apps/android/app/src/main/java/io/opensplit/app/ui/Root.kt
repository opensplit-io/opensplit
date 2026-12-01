package io.opensplit.app.ui

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.slideOutVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AccountCircle
import androidx.compose.material.icons.outlined.Groups
import androidx.compose.material.icons.outlined.Home
import androidx.compose.material.icons.outlined.Notifications
import androidx.compose.material.icons.outlined.People
import androidx.compose.material.icons.rounded.AccountCircle
import androidx.compose.material.icons.rounded.Groups
import androidx.compose.material.icons.rounded.Home
import androidx.compose.material.icons.rounded.Notifications
import androidx.compose.material.icons.rounded.People
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.Icon
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.dp
import io.opensplit.app.R
import io.opensplit.app.core.AppSheet
import io.opensplit.app.core.AppState
import io.opensplit.app.core.Route
import io.opensplit.app.core.Tab
import io.opensplit.app.ui.screens.AccountScreen
import io.opensplit.app.ui.screens.ActivityScreen
import io.opensplit.app.ui.screens.AddFriendSheet
import io.opensplit.app.ui.screens.ExpenseDetailScreen
import io.opensplit.app.ui.screens.ExpenseFormSheet
import io.opensplit.app.ui.screens.FriendDetailScreen
import io.opensplit.app.ui.screens.FriendsScreen
import io.opensplit.app.ui.screens.GroupDetailScreen
import io.opensplit.app.ui.screens.GroupsScreen
import io.opensplit.app.ui.screens.HomeScreen
import io.opensplit.app.ui.screens.JoinGroupSheet
import io.opensplit.app.ui.screens.NewGroupSheet
import io.opensplit.app.ui.screens.ReceiptSheet
import io.opensplit.app.ui.screens.SettleUpSheet
import io.opensplit.app.ui.screens.SignInScreen

@Composable
fun Root(app: AppState) {
    Box(Modifier.fillMaxSize().background(Palette.Background)) {
        when (app.phase) {
            AppState.Phase.LOADING -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                Image(painterResource(R.drawable.brand_mark), contentDescription = null, modifier = Modifier.size(120.dp))
            }
            AppState.Phase.SIGNED_OUT -> SignInScreen(app)
            AppState.Phase.SIGNED_IN -> MainTabs(app)
        }

        // Forms and flows on top of everything, sliding up like iOS sheets.
        AnimatedContent(
            targetState = app.sheet,
            transitionSpec = { (slideInVertically { it / 6 } + fadeIn()) togetherWith (slideOutVertically { it / 6 } + fadeOut()) },
            label = "sheet",
        ) { sheet ->
            if (sheet != null) {
                Box(Modifier.fillMaxSize().background(Palette.Background)) { SheetContent(app, sheet) }
            }
        }

        ToastHost(app, Modifier.align(Alignment.BottomCenter).navigationBarsPadding().padding(bottom = 96.dp))
    }
}

@Composable
private fun SheetContent(app: AppState, sheet: AppSheet) {
    val close = { app.sheet = null }
    when (sheet) {
        is AppSheet.AddExpense -> ExpenseFormSheet(app, sheet.groupId, sheet.friendId, null, close)
        is AppSheet.EditExpense -> ExpenseFormSheet(app, sheet.expense.groupId, null, sheet.expense, close)
        is AppSheet.SettleUp -> SettleUpSheet(app, sheet.draft, close)
        is AppSheet.ReceiptSplit -> ReceiptSheet(app, sheet.id, close)
        is AppSheet.Invite -> JoinGroupSheet(app, sheet.token, close)
        AppSheet.NewGroup -> NewGroupSheet(app, close)
        AppSheet.AddFriend -> AddFriendSheet(app, close)
    }
}

private data class TabItem(val tab: Tab, val icon: ImageVector, val selectedIcon: ImageVector)

private val tabItems = listOf(
    TabItem(Tab.HOME, Icons.Outlined.Home, Icons.Rounded.Home),
    TabItem(Tab.GROUPS, Icons.Outlined.Groups, Icons.Rounded.Groups),
    TabItem(Tab.FRIENDS, Icons.Outlined.People, Icons.Rounded.People),
    TabItem(Tab.ACTIVITY, Icons.Outlined.Notifications, Icons.Rounded.Notifications),
    TabItem(Tab.ACCOUNT, Icons.Outlined.AccountCircle, Icons.Rounded.AccountCircle),
)

@Composable
private fun MainTabs(app: AppState) {
    Scaffold(
        containerColor = Palette.Background,
        bottomBar = {
            NavigationBar(containerColor = Color(0xFF0B0B0D), tonalElevation = 0.dp) {
                tabItems.forEach { item ->
                    val selected = app.selectedTab == item.tab
                    val unread = if (item.tab == Tab.ACTIVITY) app.activity?.unread ?: 0 else 0
                    NavigationBarItem(
                        selected = selected,
                        onClick = { app.selectTab(item.tab) },
                        icon = {
                            BadgedBox(badge = { if (unread > 0) Badge(containerColor = Palette.Banana, contentColor = Palette.OnBanana) { Text(if (unread > 99) "99+" else unread.toString()) } }) {
                                Icon(if (selected) item.selectedIcon else item.icon, contentDescription = item.tab.label)
                            }
                        },
                        label = { Text(item.tab.label) },
                        colors = NavigationBarItemDefaults.colors(
                            selectedIconColor = Palette.OnBanana,
                            selectedTextColor = Palette.Banana,
                            indicatorColor = Palette.Banana,
                            unselectedIconColor = Palette.Muted,
                            unselectedTextColor = Palette.Muted,
                        ),
                    )
                }
            }
        },
    ) { padding ->
        // The top app bars add the status bar inset themselves.
        Box(Modifier.fillMaxSize().padding(bottom = padding.calculateBottomPadding())) {
            val stack = app.stack(app.selectedTab)
            val top = stack.lastOrNull()
            AnimatedContent(
                targetState = app.selectedTab to top,
                transitionSpec = {
                    val pushing = targetState.first == initialState.first && targetState.second != null && initialState.second != targetState.second &&
                        app.stack(targetState.first).size >= 1
                    if (targetState.first != initialState.first) {
                        fadeIn() togetherWith fadeOut()
                    } else if (pushing && targetState.second != null) {
                        (slideInHorizontally { it / 3 } + fadeIn()) togetherWith (slideOutHorizontally { -it / 5 } + fadeOut())
                    } else {
                        (slideInHorizontally { -it / 5 } + fadeIn()) togetherWith (slideOutHorizontally { it / 3 } + fadeOut())
                    }
                },
                label = "tab",
            ) { (tab, route) ->
                if (route != null) {
                    RouteScreen(app, route)
                } else {
                    when (tab) {
                        Tab.HOME -> HomeScreen(app)
                        Tab.GROUPS -> GroupsScreen(app)
                        Tab.FRIENDS -> FriendsScreen(app)
                        Tab.ACTIVITY -> ActivityScreen(app)
                        Tab.ACCOUNT -> AccountScreen(app)
                    }
                }
            }
        }
    }
}

@Composable
private fun RouteScreen(app: AppState, route: Route) {
    when (route) {
        is Route.Group -> GroupDetailScreen(app, route.id)
        is Route.Friend -> FriendDetailScreen(app, route.id)
        is Route.Expense -> ExpenseDetailScreen(app, route.id)
    }
}
