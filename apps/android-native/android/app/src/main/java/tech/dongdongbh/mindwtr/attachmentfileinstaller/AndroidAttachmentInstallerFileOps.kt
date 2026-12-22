package tech.dongdongbh.mindwtr.attachmentfileinstaller

import android.system.ErrnoException
import android.system.Os
import android.system.OsConstants
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.security.MessageDigest
import java.util.UUID


internal sealed class LinkAttemptOutcome {
  data object Linked : LinkAttemptOutcome()
  data object AlreadyExists : LinkAttemptOutcome()
  data class Retry(val errno: Int, val cause: ErrnoException) : LinkAttemptOutcome()
  data class Failed(val errno: Int, val cause: ErrnoException) : LinkAttemptOutcome()
}


internal sealed class CopyExclusiveOutcome {
  data object Published : CopyExclusiveOutcome()
  data object AlreadyExists : CopyExclusiveOutcome()
  data class Failed(val errno: Int?, val cause: Throwable) : CopyExclusiveOutcome()
}

internal class AndroidAttachmentInstallerFileOps : AttachmentInstallerFileOps {
  internal var usedExclusiveCopyFallback = false
    private set

  override fun canonical(file: File): File = file.canonicalFile

  override fun ensureDirectory(directory: File) {
    if (!directory.exists() && !directory.mkdirs()) {
      throw AttachmentInstallerFailure("Managed attachment root could not be created")
    }
  }

  override fun nodeKind(file: File): InstallerNodeKind {
    val stat = try {
      Os.lstat(file.path)
    } catch (error: ErrnoException) {
      if (error.errno == OsConstants.ENOENT) return InstallerNodeKind.MISSING
      throw AttachmentInstallerFailure("Could not inspect ${file.path}", error)
    }
    return when {
      OsConstants.S_ISLNK(stat.st_mode) -> InstallerNodeKind.SYMLINK
      OsConstants.S_ISREG(stat.st_mode) -> InstallerNodeKind.REGULAR_FILE
      OsConstants.S_ISDIR(stat.st_mode) -> InstallerNodeKind.DIRECTORY
      else -> InstallerNodeKind.OTHER
    }
  }

  override fun fileIdentity(file: File): AttachmentFileIdentity {
    val stat = try {
      Os.lstat(file.path)
    } catch (error: Throwable) {
      throw AttachmentInstallerFailure("Could not inspect attachment identity", error)
    }
    if (!OsConstants.S_ISREG(stat.st_mode)) {
      throw AttachmentInstallerFailure("Attachment path is not a regular file")
    }
    return AttachmentFileIdentity(
      fileKey = "${stat.st_dev}:${stat.st_ino}",
      size = stat.st_size,
      modificationTimeNs = stat.st_mtim.tv_sec * 1_000_000_000L + stat.st_mtim.tv_nsec,
      changeTimeNs = stat.st_ctim.tv_sec * 1_000_000_000L + stat.st_ctim.tv_nsec,
    )
  }

  override fun copySnapshot(source: File, destination: File) {
    val outputDescriptor = try {
      Os.open(
        destination.path,
        OsConstants.O_WRONLY or OsConstants.O_CREAT or OsConstants.O_EXCL or OsConstants.O_NOFOLLOW,
        0x180,
      )
    } catch (error: Throwable) {
      throw AttachmentInstallerFailure("Installer candidate already exists", error)
    }
    try {
      FileOutputStream(outputDescriptor).use { output ->
        openRegularInput(source).use { input ->
          input.copyTo(output)
          output.fd.sync()
        }
      }
      destination.parentFile?.let(::syncDirectory)
    } catch (error: Throwable) {
      try {
        destination.delete()
      } catch (_: Throwable) {
      }
      throw AttachmentInstallerFailure("Could not snapshot staged attachment", error)
    }
  }

  override fun sha256(file: File): String {
    val digest = MessageDigest.getInstance("SHA-256")
    openRegularInput(file).use { input ->
      val buffer = ByteArray(DEFAULT_BUFFER_SIZE)
      while (true) {
        val count = input.read(buffer)
        if (count < 0) break
        if (count > 0) digest.update(buffer, 0, count)
      }
    }
    return digest.digest().joinToString(separator = "") { byte -> "%02x".format(byte.toInt() and 0xff) }
  }


  internal var linkFile: (source: File, destination: File) -> LinkAttemptOutcome = ::realLinkFile

  private fun realLinkFile(source: File, destination: File): LinkAttemptOutcome {
    return try {
      Os.link(source.path, destination.path)
      LinkAttemptOutcome.Linked
    } catch (error: ErrnoException) {
      when (error.errno) {
        OsConstants.EEXIST -> LinkAttemptOutcome.AlreadyExists
        OsConstants.EXDEV, OsConstants.EPERM, OsConstants.EOPNOTSUPP, OsConstants.ENOTSUP, OsConstants.EACCES ->
          LinkAttemptOutcome.Retry(error.errno, error)
        else -> LinkAttemptOutcome.Failed(error.errno, error)
      }
    }
  }


  internal var copyExclusive: (source: File, destination: File) -> CopyExclusiveOutcome = ::realCopyExclusive

  private fun realCopyExclusive(source: File, destination: File): CopyExclusiveOutcome {
    val descriptor = try {
      Os.open(
        destination.path,
        OsConstants.O_CREAT or OsConstants.O_EXCL or OsConstants.O_WRONLY or OsConstants.O_NOFOLLOW,
        0x180,
      )
    } catch (error: ErrnoException) {
      return if (error.errno == OsConstants.EEXIST) {
        CopyExclusiveOutcome.AlreadyExists
      } else {
        CopyExclusiveOutcome.Failed(error.errno, error)
      }
    }
    try {
      FileOutputStream(descriptor).use { output ->
        openRegularInput(source).use { input ->
          input.copyTo(output)
          output.fd.sync()
        }
      }
      destination.parentFile?.let(::syncDirectory)
    } catch (error: Throwable) {
      try {
        destination.delete()
      } catch (_: Throwable) {
      }
      return CopyExclusiveOutcome.Failed(null, error)
    }
    try {
      Os.remove(source.path)
    } catch (_: Throwable) {


    }
    return CopyExclusiveOutcome.Published
  }


  internal var errnoName: (Int) -> String? = OsConstants::errnoName

  private fun describeErrno(errno: Int): String = errnoName(errno) ?: "errno $errno"

  override fun moveExclusive(source: File, destination: File): Boolean {
    return when (val attempt = linkFile(source, destination)) {
      LinkAttemptOutcome.AlreadyExists -> false
      LinkAttemptOutcome.Linked -> {
        try {
          Os.remove(source.path)
        } catch (error: Throwable) {


          throw AttachmentInstallerFailure("Published attachment generation could not release its old path", error)
        }
        true
      }
      is LinkAttemptOutcome.Retry -> {
        when (val copied = copyExclusive(source, destination)) {
          CopyExclusiveOutcome.AlreadyExists -> false
          CopyExclusiveOutcome.Published -> {
            usedExclusiveCopyFallback = true
            true
          }
          is CopyExclusiveOutcome.Failed -> throw AttachmentInstallerFailure(
            "Could not publish attachment generation (${copied.errno?.let(::describeErrno) ?: "copy failed"})",
            copied.cause,
          )
        }
      }
      is LinkAttemptOutcome.Failed -> throw AttachmentInstallerFailure(
        "Could not publish attachment generation (${describeErrno(attempt.errno)})",
        attempt.cause,
      )
    }
  }

  override fun delete(file: File) {
    try {
      Os.remove(file.path)
    } catch (error: ErrnoException) {
      if (error.errno != OsConstants.ENOENT) {
        throw AttachmentInstallerFailure("Could not remove installer artifact", error)
      }
    }
  }

  override fun readUtf8(file: File): String = file.readText(Charsets.UTF_8)

  override fun writeUtf8Durably(file: File, content: String) {
    val temporary = File(file.parentFile, "${file.name}.write-${UUID.randomUUID()}")
    try {
      FileOutputStream(temporary).use { output ->
        output.write(content.toByteArray(Charsets.UTF_8))
        output.fd.sync()
      }
      Os.rename(temporary.path, file.path)
      file.parentFile?.let(::syncDirectory)
    } catch (error: Throwable) {
      try {
        temporary.delete()
      } catch (_: Throwable) {
      }
      throw AttachmentInstallerFailure("Could not persist attachment install journal", error)
    }
  }

  override fun syncDirectory(directory: File) {
    val descriptor = try {
      Os.open(directory.path, OsConstants.O_RDONLY or OsConstants.O_NOFOLLOW, 0)
    } catch (error: Throwable) {
      throw AttachmentInstallerFailure("Could not open attachment directory for durability", error)
    }
    try {
      if (!OsConstants.S_ISDIR(Os.fstat(descriptor).st_mode)) {
        throw AttachmentInstallerFailure("Attachment durability path is not a directory")
      }
      Os.fsync(descriptor)
    } catch (error: Throwable) {
      throw AttachmentInstallerFailure("Could not sync attachment directory", error)
    } finally {
      Os.close(descriptor)
    }
  }

  override fun <T> withExclusiveLock(lockFile: File, action: () -> T): T {
    val descriptor = try {
      Os.open(
        lockFile.path,
        OsConstants.O_CREAT or OsConstants.O_RDWR or OsConstants.O_NOFOLLOW,
        0x180,
      )
    } catch (error: Throwable) {
      throw AttachmentInstallerFailure("Could not open attachment installer lock", error)
    }
    FileOutputStream(descriptor).use { owner ->
      val lock = try {
        owner.channel.lock()
      } catch (error: Throwable) {
        throw AttachmentInstallerFailure("Could not acquire attachment installer lock", error)
      }
      lock.use { return action() }
    }
  }

  private fun openRegularInput(file: File): FileInputStream {
    val descriptor = try {
      Os.open(file.path, OsConstants.O_RDONLY or OsConstants.O_NOFOLLOW, 0)
    } catch (error: Throwable) {
      throw AttachmentInstallerFailure("Could not open regular attachment file", error)
    }
    try {
      if (!OsConstants.S_ISREG(Os.fstat(descriptor).st_mode)) {
        throw AttachmentInstallerFailure("Attachment path is not a regular file")
      }
      return FileInputStream(descriptor)
    } catch (error: Throwable) {
      Os.close(descriptor)
      throw error
    }
  }
}
