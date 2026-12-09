# kotlinx.serialization and the other libraries ship their own rules.
# Keep the names of serializable API models readable in crash reports.
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile

# Room creates its generated databases by reflection (Class.forName + no-arg
# constructor). WorkManager (pulled in by the Glance widget) is one of them:
# without this, the release build crashes at startup with "Failed to create an
# instance of androidx.work.impl.WorkDatabase".
-keep class * extends androidx.room.RoomDatabase { <init>(); }
-keep class androidx.work.impl.WorkDatabase_Impl { *; }
