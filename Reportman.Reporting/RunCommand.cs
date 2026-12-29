using System;
using System.Collections;
using System.Data;
using System.Data.Common;
using System.Reflection;
using System.Threading;

namespace Reportman.Reporting
{
    /// <summary>
    /// The command of a query while the run of its report can be cancelled (BaseReport.RunCancellation):
    /// when it is, the call that waits for the database is stopped with <see cref="IDbCommand.Cancel"/> from
    /// another thread. Not only the execution: some databases answer it at once and make the client wait at
    /// the first row (a sum in Firebird), so every read of its reader is watched too.
    /// </summary>
    internal sealed class RunCommand : IDisposable
    {
        private const int RetryMilliseconds = 200;

        private readonly IDbCommand command;
        private readonly CancellationToken token;
        private readonly CancellationTokenRegistration registration;
        // 1 while a thread waits for the database in a call of this command
        private int waiting;

        private RunCommand(IDbCommand command, CancellationToken token)
        {
            this.command = command;
            this.token = token;
            registration = token.Register(StopWaiting);
        }

        /// <summary>Null when nobody can cancel the run: the command is then used directly.</summary>
        public static RunCommand Watch(IDbCommand command, CancellationToken token)
        {
            return token.CanBeCanceled ? new RunCommand(command, token) : null;
        }

        public bool Cancelled
        {
            get { return token.IsCancellationRequested; }
        }

        // Runs in the thread that cancels: the work goes to another one, some providers wait in Cancel
        private void StopWaiting()
        {
            ThreadPool.QueueUserWorkItem(delegate
            {
                // Again until the call ends: a cancel that arrives before the query reached the server is lost
                while (Volatile.Read(ref waiting) != 0)
                {
                    CancelCommand();
                    Thread.Sleep(RetryMilliseconds);
                }
            });
        }

        /// <summary>Asks the provider to stop the command. It never fails: it may have just ended.</summary>
        public void CancelCommand()
        {
            try
            {
                command.Cancel();
            }
            catch (Exception)
            {
            }
            try
            {
                InterruptSqlite(command.Connection);
            }
            catch (Exception)
            {
            }
        }

        // The Cancel of the commands of the SQLite providers does not stop a running query: their connection
        // does (sqlite3_interrupt). The engine does not reference them
        private static void InterruptSqlite(IDbConnection connection)
        {
            if (connection == null)
                return;
            Type type = connection.GetType();
            if (type.FullName == "System.Data.SQLite.SQLiteConnection")
            {
                MethodInfo cancel = type.GetMethod("Cancel", Type.EmptyTypes);
                if (cancel != null)
                    cancel.Invoke(connection, null);
            }
            else if (type.FullName == "Microsoft.Data.Sqlite.SqliteConnection")
            {
                PropertyInfo property = type.GetProperty("Handle");
                object handle = property == null ? null : property.GetValue(connection, null);
                Type raw = handle == null ? null : handle.GetType().Assembly.GetType("SQLitePCL.raw");
                MethodInfo interrupt = raw == null ? null : raw.GetMethod("sqlite3_interrupt");
                if (interrupt != null)
                    interrupt.Invoke(null, new object[] { handle });
            }
        }

        /// <summary>
        /// A call that waits for the database. When the run was cancelled it always ends in an
        /// <see cref="OperationCanceledException"/>: with the error of the database or without any, as a query
        /// that is cut may look like one that had no more rows.
        /// </summary>
        public T Call<T>(Func<T> call)
        {
            T result;
            Interlocked.Exchange(ref waiting, 1);
            try
            {
                token.ThrowIfCancellationRequested();
                result = call();
            }
            catch (Exception E) when (token.IsCancellationRequested && !(E is OperationCanceledException))
            {
                throw new OperationCanceledException(E.Message, E, token);
            }
            finally
            {
                Interlocked.Exchange(ref waiting, 0);
            }
            if (token.IsCancellationRequested)
            {
                IDisposable disposable = result as IDisposable;
                if (disposable != null)
                    disposable.Dispose();
                token.ThrowIfCancellationRequested();
            }
            return result;
        }

        /// <summary>Executes the command: its reader is watched until it is closed.</summary>
        public IDataReader ExecuteReader(Func<IDataReader> execute)
        {
            return new RunReader(this, Call(execute));
        }

        public void Dispose()
        {
            registration.Dispose();
        }
    }

    /// <summary>The reader of a <see cref="RunCommand"/>: the one of the provider with its reads watched.</summary>
    internal sealed class RunReader : DbDataReader
    {
        private readonly RunCommand command;
        private readonly IDataReader reader;
        private readonly Func<bool> read;
        private readonly Func<bool> nextResult;
        private bool finished;
        private bool closed;

        public RunReader(RunCommand command, IDataReader reader)
        {
            this.command = command;
            this.reader = reader;
            read = reader.Read;
            nextResult = reader.NextResult;
        }

        public override bool Read()
        {
            bool result = command.Call(read);
            finished = !result;
            return result;
        }

        public override bool NextResult()
        {
            return command.Call(nextResult);
        }

        public override void Close()
        {
            if (closed)
                return;
            closed = true;
            // Closing the reader of a query that has more rows reads all of them in some providers (SqlClient,
            // Npgsql), unless the command is cancelled before
            if (command.Cancelled && !finished)
                command.CancelCommand();
            command.Dispose();
            reader.Close();
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                Close();
                reader.Dispose();
            }
            base.Dispose(disposing);
        }

        public override DataTable GetSchemaTable() { return reader.GetSchemaTable(); }
        public override int Depth { get { return reader.Depth; } }
        public override int FieldCount { get { return reader.FieldCount; } }
        public override bool HasRows
        {
            get
            {
                DbDataReader dbreader = reader as DbDataReader;
                if (dbreader == null)
                    throw new NotSupportedException();
                return dbreader.HasRows;
            }
        }
        public override bool IsClosed { get { return reader.IsClosed; } }
        public override int RecordsAffected { get { return reader.RecordsAffected; } }
        public override object this[int ordinal] { get { return reader[ordinal]; } }
        public override object this[string name] { get { return reader[name]; } }
        public override bool GetBoolean(int ordinal) { return reader.GetBoolean(ordinal); }
        public override byte GetByte(int ordinal) { return reader.GetByte(ordinal); }
        public override long GetBytes(int ordinal, long dataOffset, byte[] buffer, int bufferOffset, int length)
        {
            return reader.GetBytes(ordinal, dataOffset, buffer, bufferOffset, length);
        }
        public override char GetChar(int ordinal) { return reader.GetChar(ordinal); }
        public override long GetChars(int ordinal, long dataOffset, char[] buffer, int bufferOffset, int length)
        {
            return reader.GetChars(ordinal, dataOffset, buffer, bufferOffset, length);
        }
        public override string GetDataTypeName(int ordinal) { return reader.GetDataTypeName(ordinal); }
        public override DateTime GetDateTime(int ordinal) { return reader.GetDateTime(ordinal); }
        public override decimal GetDecimal(int ordinal) { return reader.GetDecimal(ordinal); }
        public override double GetDouble(int ordinal) { return reader.GetDouble(ordinal); }
        public override Type GetFieldType(int ordinal) { return reader.GetFieldType(ordinal); }
        public override float GetFloat(int ordinal) { return reader.GetFloat(ordinal); }
        public override Guid GetGuid(int ordinal) { return reader.GetGuid(ordinal); }
        public override short GetInt16(int ordinal) { return reader.GetInt16(ordinal); }
        public override int GetInt32(int ordinal) { return reader.GetInt32(ordinal); }
        public override long GetInt64(int ordinal) { return reader.GetInt64(ordinal); }
        public override string GetName(int ordinal) { return reader.GetName(ordinal); }
        public override int GetOrdinal(string name) { return reader.GetOrdinal(name); }
        public override string GetString(int ordinal) { return reader.GetString(ordinal); }
        public override object GetValue(int ordinal) { return reader.GetValue(ordinal); }
        public override int GetValues(object[] values) { return reader.GetValues(values); }
        public override bool IsDBNull(int ordinal) { return reader.IsDBNull(ordinal); }
        public override IEnumerator GetEnumerator() { return new DbEnumerator(this); }
    }
}
