$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)

try {
    Add-Type -TypeDefinition @'
using System;
using System.IO;
using System.Runtime.InteropServices;

namespace Csay
{
    public static class WindowsRecycleBin
    {
        private const uint Silent = 0x0004;
        private const uint NoConfirmation = 0x0010;
        private const uint NoErrorUI = 0x0400;
        private const uint RecycleOnDelete = 0x00080000;
        private const uint EarlyFailure = 0x00100000;

        [ComImport, Guid("3AD05575-8857-4850-9277-11B85BDB8E09")]
        private class FileOperation { }

        [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IShellItem { }

        // Keep the native vtable order through GetAnyOperationsAborted.
        [ComImport, Guid("947AAB5F-0A5C-4C13-B4D6-4BF7836FC9F8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IFileOperation
        {
            void Advise(IntPtr sink, out uint cookie);
            void Unadvise(uint cookie);
            void SetOperationFlags(uint flags);
            void SetProgressMessage([MarshalAs(UnmanagedType.LPWStr)] string message);
            void SetProgressDialog(IntPtr dialog);
            void SetProperties(IntPtr properties);
            void SetOwnerWindow(IntPtr owner);
            void ApplyPropertiesToItem(IShellItem item);
            void ApplyPropertiesToItems(IntPtr items);
            void RenameItem(IShellItem item, [MarshalAs(UnmanagedType.LPWStr)] string name, IntPtr sink);
            void RenameItems(IntPtr items, [MarshalAs(UnmanagedType.LPWStr)] string name);
            void MoveItem(IShellItem item, IShellItem destination, [MarshalAs(UnmanagedType.LPWStr)] string name, IntPtr sink);
            void MoveItems(IntPtr items, IShellItem destination);
            void CopyItem(IShellItem item, IShellItem destination, [MarshalAs(UnmanagedType.LPWStr)] string name, IntPtr sink);
            void CopyItems(IntPtr items, IShellItem destination);
            void DeleteItem(IShellItem item, IntPtr sink);
            void DeleteItems(IntPtr items);
            void NewItem(IShellItem destination, uint attributes, [MarshalAs(UnmanagedType.LPWStr)] string name,
                [MarshalAs(UnmanagedType.LPWStr)] string templateName, IntPtr sink);
            [PreserveSig] int PerformOperations();
            void GetAnyOperationsAborted([MarshalAs(UnmanagedType.Bool)] out bool aborted);
        }

        [DllImport("shell32.dll", ExactSpelling = true, CharSet = CharSet.Unicode)]
        private static extern int SHCreateItemFromParsingName(string path, IntPtr context, ref Guid iid, out IShellItem item);

        public static void Recycle(string[] paths)
        {
            var operation = (IFileOperation)new FileOperation();
            var items = new IShellItem[paths.Length];
            try
            {
                operation.SetOperationFlags(Silent | NoConfirmation | NoErrorUI | RecycleOnDelete | EarlyFailure);
                Guid iid = typeof(IShellItem).GUID;
                for (int index = 0; index < paths.Length; index++)
                {
                    Marshal.ThrowExceptionForHR(SHCreateItemFromParsingName(paths[index], IntPtr.Zero, ref iid, out items[index]));
                    operation.DeleteItem(items[index], IntPtr.Zero);
                }

                int status = operation.PerformOperations();
                bool aborted;
                operation.GetAnyOperationsAborted(out aborted);
                Marshal.ThrowExceptionForHR(status);
                if (aborted)
                    throw new IOException("Windows could not move all items to the Recycle Bin.");
            }
            finally
            {
                foreach (var item in items)
                    if (item != null) Marshal.ReleaseComObject(item);
                Marshal.ReleaseComObject(operation);
            }
        }
    }
}
'@
    [string[]]$paths = ConvertFrom-Json -InputObject $env:CSAY_RECYCLE_PATHS
    [Csay.WindowsRecycleBin]::Recycle($paths)
} catch {
    [Console]::Error.WriteLine($_.Exception.GetBaseException().Message)
    exit 1
}
