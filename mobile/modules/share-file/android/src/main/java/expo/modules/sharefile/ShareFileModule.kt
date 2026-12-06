package expo.modules.sharefile

import android.content.ClipData
import android.content.Intent
import android.net.Uri
import androidx.core.content.FileProvider
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File

// The phone share sheet with a file AND a message together — what the website
// does on phones for "Share on WhatsApp" (navigator.share({ files, text })).
// expo-sharing can only send the file, so this builds the same ACTION_SEND
// intent with EXTRA_TEXT added. It reuses expo-sharing's FileProvider
// ("<package>.SharingFileProvider", which already covers the cache folder).
class ShareFileModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("ShareFile")

    AsyncFunction("shareFileWithText") { fileUri: String, mimeType: String, text: String, title: String? ->
      val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
      val path = Uri.parse(fileUri).path ?: throw CodedException("E_BAD_FILE", "Not a local file: $fileUri", null)
      // Only files the app itself wrote to its cache folder may be shared —
      // resolve "..", symlinks etc. first so nothing else can slip through.
      val file = File(path).canonicalFile
      val cacheDir = context.cacheDir.canonicalFile
      if (!file.path.startsWith(cacheDir.path + File.separator)) {
        throw CodedException("E_BAD_FILE", "Only files in the app's cache can be shared", null)
      }
      if (!file.isFile) throw CodedException("E_BAD_FILE", "File not found: $fileUri", null)

      val contentUri = FileProvider.getUriForFile(context, context.applicationInfo.packageName + ".SharingFileProvider", file)
      val send = Intent(Intent.ACTION_SEND).apply {
        type = mimeType
        putExtra(Intent.EXTRA_STREAM, contentUri)
        putExtra(Intent.EXTRA_TEXT, text)
        clipData = ClipData.newRawUri("", contentUri)
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      }
      val chooser = Intent.createChooser(send, title)
      appContext.throwingActivity.startActivity(chooser)
      true
    }
  }
}
