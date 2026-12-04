function Select-CsayPath(
    [string]$Title,
    [string]$InitialDirectory,
    [IntPtr]$Owner = [IntPtr]::Zero,
    [switch]$Folder,
    [System.Collections.IDictionary]$FileTypes
) {
    if (-not ('Csay.WindowsPathDialog' -as [type])) {
        Add-Type -TypeDefinition @'
using System;
using System.Collections;
using System.IO;
using System.Runtime.InteropServices;

namespace Csay
{
    public static class WindowsPathDialog
    {
        private const uint PickFolders = 0x20;
        private const uint ForceFileSystem = 0x40;
        private const uint FileSystemPath = 0x80058000;
        private const int Cancelled = unchecked((int)0x800704C7);

        [ComImport, Guid("DC1C5A9C-E88A-4DDE-A5A1-60F82A20AEF7")]
        private class FileOpenDialog { }

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        private struct FileTypeFilter
        {
            public string Name;
            public string Pattern;
        }

        // Keep the native COM method order through GetResult.
        [ComImport, Guid("42F85136-DB7E-439C-85F1-E4075D135FC8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IFileDialog
        {
            [PreserveSig] int Show(IntPtr owner);
            void SetFileTypes(uint count, [In, MarshalAs(UnmanagedType.LPArray, SizeParamIndex = 0)] FileTypeFilter[] filters);
            void SetFileTypeIndex(uint index);
            void GetFileTypeIndex(out uint index);
            void Advise(IntPtr events, out uint cookie);
            void Unadvise(uint cookie);
            void SetOptions(uint options);
            void GetOptions(out uint options);
            void SetDefaultFolder(IShellItem folder);
            void SetFolder(IShellItem folder);
            void GetFolder(out IShellItem folder);
            void GetCurrentSelection(out IShellItem selection);
            void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string name);
            void GetFileName(out IntPtr name);
            void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string title);
            void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string label);
            void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string label);
            void GetResult(out IShellItem item);
        }

        [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IShellItem
        {
            void BindToHandler(IntPtr context, ref Guid handler, ref Guid iid, out IntPtr result);
            void GetParent(out IShellItem parent);
            void GetDisplayName(uint format, out IntPtr name);
        }

        [DllImport("shell32.dll", ExactSpelling = true, CharSet = CharSet.Unicode)]
        private static extern int SHCreateItemFromParsingName(string path, IntPtr context, ref Guid iid, out IShellItem item);

        public static string Pick(IntPtr owner, string title, string initialDirectory, bool folder, IDictionary fileTypes)
        {
            var dialog = (IFileDialog)new FileOpenDialog();
            IShellItem initialFolder = null;
            IShellItem result = null;
            IntPtr path = IntPtr.Zero;
            try
            {
                uint options;
                dialog.GetOptions(out options);
                if (folder)
                    options |= PickFolders;
                dialog.SetOptions(options | ForceFileSystem);
                dialog.SetTitle(title);
                if (!folder && fileTypes != null && fileTypes.Count != 0)
                {
                    var filters = new FileTypeFilter[fileTypes.Count];
                    int index = 0;
                    foreach (DictionaryEntry fileType in fileTypes)
                    {
                        filters[index++] = new FileTypeFilter
                        {
                            Name = (string)fileType.Key,
                            Pattern = (string)fileType.Value
                        };
                    }
                    dialog.SetFileTypes((uint)filters.Length, filters);
                    dialog.SetFileTypeIndex(1);
                }

                if (Directory.Exists(initialDirectory))
                {
                    Guid iid = typeof(IShellItem).GUID;
                    Marshal.ThrowExceptionForHR(SHCreateItemFromParsingName(
                        Path.GetFullPath(initialDirectory), IntPtr.Zero, ref iid, out initialFolder));
                    dialog.SetFolder(initialFolder);
                }

                int status = dialog.Show(owner);
                if (status == Cancelled)
                    return null;
                Marshal.ThrowExceptionForHR(status);

                dialog.GetResult(out result);
                result.GetDisplayName(FileSystemPath, out path);
                return Marshal.PtrToStringUni(path);
            }
            finally
            {
                Marshal.FreeCoTaskMem(path);
                if (result != null)
                    Marshal.ReleaseComObject(result);
                if (initialFolder != null)
                    Marshal.ReleaseComObject(initialFolder);
                Marshal.ReleaseComObject(dialog);
            }
        }
    }
}
'@
    }
    [Csay.WindowsPathDialog]::Pick($Owner, $Title, $InitialDirectory, $Folder.IsPresent, $FileTypes)
}
