using System;
using System.Collections.Generic;
using System.ComponentModel.Composition;
using System.Diagnostics;
using System.IO;
using System.Runtime.Serialization;
using System.Runtime.Serialization.Json;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.VisualStudio.LanguageServer.Client;
using Microsoft.VisualStudio.Threading;
using Microsoft.VisualStudio.Utilities;

namespace Csay.VisualStudio
{
    public static class CsayContent
    {
        [Export, Name("csay"), BaseDefinition(CodeRemoteContentDefinition.CodeRemoteContentTypeName)]
        internal static ContentTypeDefinition ContentType = null;

        [Export, FileExtension(".csay"), ContentType("csay")]
        internal static FileExtensionToContentTypeDefinition FileType = null;
    }

    [Export(typeof(ILanguageClient)), ContentType("csay")]
    public sealed class CsayLanguageClient : ILanguageClient
    {
        [DataContract]
        private sealed class Installation
        {
            [DataMember(Name = "root")] public string Root { get; set; }
            [DataMember(Name = "node")] public string Node { get; set; }
        }

        public string Name => "Csay";
        public IEnumerable<string> ConfigurationSections => null;
        public object InitializationOptions => null;
        public IEnumerable<string> FilesToWatch => new[] { "**/*.csay", "**/Csay中文别名.json" };
        public event AsyncEventHandler<EventArgs> StartAsync;
        public event AsyncEventHandler<EventArgs> StopAsync { add { } remove { } }

        public Task OnLoadedAsync() => StartAsync.InvokeAsync(this, EventArgs.Empty);
        public Task OnServerInitializedAsync() => Task.CompletedTask;
#if CSAY_LEGACY_VS
        public Task OnServerInitializeFailedAsync(Exception error) => Task.CompletedTask;
#else
        public bool ShowNotificationOnInitializeFailed => true;
        public Task<InitializationFailureContext> OnServerInitializeFailedAsync(ILanguageClientInitializationInfo error) =>
            Task.FromResult<InitializationFailureContext>(null);
#endif

        public Task<Connection> ActivateAsync(CancellationToken token)
        {
            token.ThrowIfCancellationRequested();
            var defaultRoot = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Csay");
            var configPath = Path.Combine(defaultRoot, "editor", "external-editors.json");
            var installation = new Installation();
            if (File.Exists(configPath))
            {
                using (var stream = File.OpenRead(configPath))
                    installation = (Installation)new DataContractJsonSerializer(typeof(Installation)).ReadObject(stream);
            }
            var root = installation.Root ?? defaultRoot;
            var server = Path.Combine(root, "tools", "语言服务.mjs");
            if (!File.Exists(server))
                throw new FileNotFoundException("请在 Csay 设置 → 外部编辑器中登记安装位置。", server);
            var bundledNode = Path.Combine(root, "node", "node.exe");
            var process = Process.Start(new ProcessStartInfo
            {
                FileName = installation.Node ?? (File.Exists(bundledNode) ? bundledNode : "node.exe"),
                Arguments = "--experimental-strip-types \"" + server + "\"",
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardInput = true,
                RedirectStandardOutput = true,
            });
            if (process == null) throw new InvalidOperationException("无法启动 Csay 语言服务。");
            return Task.FromResult(new Connection(process.StandardOutput.BaseStream, process.StandardInput.BaseStream));
        }
    }
}
