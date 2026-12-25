package com.examreader

import android.app.Activity
import android.content.IntentSender
import androidx.activity.result.ActivityResult
import androidx.activity.result.IntentSenderRequest
import androidx.activity.result.contract.ActivityResultContracts
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate

class MainActivity : ReactActivity() {

  private var pendingScannerCallback: ((ActivityResult) -> Unit)? = null

  private val documentScannerLauncher =
      registerForActivityResult(ActivityResultContracts.StartIntentSenderForResult()) { result ->
        val callback = pendingScannerCallback
        pendingScannerCallback = null
        callback?.invoke(result)
      }

  fun launchDocumentScanner(
      intentSender: IntentSender,
      onResult: (ActivityResult) -> Unit,
  ) {
    pendingScannerCallback = onResult
    try {
      val request = IntentSenderRequest.Builder(intentSender).build()
      documentScannerLauncher.launch(request)
    } catch (e: Exception) {
      pendingScannerCallback = null
      throw e
    }
  }

  override fun onDestroy() {
    val callback = pendingScannerCallback
    pendingScannerCallback = null
    callback?.invoke(ActivityResult(Activity.RESULT_CANCELED, null))
    super.onDestroy()
  }

  /**
   * Returns the name of the main component registered from JavaScript. This is used to schedule
   * rendering of the component.
   */
  override fun getMainComponentName(): String = "ExamReader"

  /**
   * Returns the instance of the [ReactActivityDelegate]. We use [DefaultReactActivityDelegate]
   * which allows you to enable New Architecture with a single boolean flags [fabricEnabled]
   */
  override fun createReactActivityDelegate(): ReactActivityDelegate =
      DefaultReactActivityDelegate(this, mainComponentName, fabricEnabled)
}

