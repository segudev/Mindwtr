package tech.dongdongbh.mindwtr.quicksettings

import android.app.PendingIntent
import android.content.Intent
import android.os.Build
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService
import tech.dongdongbh.mindwtr.pilot.R

class CaptureTileService : TileService() {
  override fun onTileAdded() {
    super.onTileAdded()
    updateTileState()
  }

  override fun onStartListening() {
    super.onStartListening()
    updateTileState()
  }

  override fun onClick() {
    super.onClick()

    if (isLocked) {
      unlockAndRun { launchQuickCapture() }
      return
    }

    launchQuickCapture()
  }

  private fun updateTileState() {
    qsTile?.apply {
      label = getString(R.string.quick_settings_capture_tile_label)
      contentDescription = getString(R.string.quick_settings_capture_tile_description)
      state = Tile.STATE_ACTIVE
      updateTile()
    }
  }

  @Suppress("DEPRECATION")
  private fun launchQuickCapture() {
    val intent = Intent().apply {
      setClassName(packageName, QUICK_CAPTURE_ACTIVITY)
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      val pendingIntent = PendingIntent.getActivity(
        this,
        CAPTURE_REQUEST_CODE,
        intent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
      )
      startActivityAndCollapse(pendingIntent)
    } else {
      startActivityAndCollapse(intent)
    }
  }

  companion object {
    private const val QUICK_CAPTURE_ACTIVITY = "tech.dongdongbh.mindwtr.androidwidget.QuickCaptureActivity"
    private const val CAPTURE_REQUEST_CODE = 461
  }
}
